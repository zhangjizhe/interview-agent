jest.mock('@zilliz/milvus2-sdk-node', () => ({
  MilvusClient: jest.fn(() => ({})),
  ConsistencyLevelEnum: { Strong: 0 },
}));
jest.mock('../modules/agent/interview-agent.service', () => ({
  InterviewAgentService: class {},
}));
jest.mock('../modules/agent/multi-agent.service', () => ({
  MultiAgentService: class {},
}));

import { ConflictException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ResumeRAGService } from '../modules/interview/services/resume-rag.service';
import { LlmGatewayService } from '../modules/llm/llm.gateway.service';
import { DeepseekProvider } from '../modules/llm/providers/deepseek.provider';
import { InterviewLifecycleController } from '../modules/interview/controllers/interview-lifecycle.controller';
import { tenantContext } from '../modules/organizations/tenant-context';

describe('Resilience & Pipeline Recovery Contracts', () => {
  const prevBackend = process.env.MEMORY_VECTOR_BACKEND;

  afterEach(() => {
    if (prevBackend === undefined) delete process.env.MEMORY_VECTOR_BACKEND;
    else process.env.MEMORY_VECTOR_BACKEND = prevBackend;
  });

  it('recognizes HTTP 400 Arrearage / insufficient_quota as permanent provider failure in LlmGatewayService', () => {
    const gateway = Object.create(LlmGatewayService.prototype);
    const arrearageErr = Object.assign(new Error('400 Access denied, please make sure your account is in good standing (Arrearage)'), {
      status: 400,
      code: 'Arrearage',
    });
    const normalPayloadErr = Object.assign(new Error('Invalid temperature value'), { status: 400 });

    expect(gateway['isPermanentProviderError'](arrearageErr)).toBe(true);
    expect(gateway['isPermanentProviderError'](normalPayloadErr)).toBe(false);
  });

  it('stores and queries resumes via Qdrant with tenant isolation and lexical fallback when Qwen embedding is in Arrearage', async () => {
    process.env.MEMORY_VECTOR_BACKEND = 'qdrant';
    const points = new Map<string, any>();
    const qdrantClient = {
      getCollections: jest.fn(async () => ({ collections: [] })),
      createCollection: jest.fn(async () => ({})),
      upsert: jest.fn(async (_col: string, body: any) => {
        for (const p of body.points) points.set(p.id, p);
      }),
      retrieve: jest.fn(async (_col: string, body: any) =>
        body.ids.map((id: string) => points.get(id)).filter(Boolean),
      ),
      scroll: jest.fn(async (_col: string, body: any) => {
        const must = body.filter?.must || [];
        const org = must.find((m: any) => m.key === 'organizationId')?.match?.value;
        const uid = must.find((m: any) => m.key === 'userId')?.match?.value;
        const matched = [...points.values()].filter(
          (p) => p.payload.organizationId === org && p.payload.userId === uid,
        );
        return { points: matched };
      }),
    };
    const llmGateway = {
      embedText: jest.fn().mockRejectedValue(Object.assign(new Error('Account Arrearage'), { status: 400, code: 'Arrearage' })),
    };

    const service = new ResumeRAGService(
      new ConfigService({ qwen: { apiKey: 'test' } }),
      llmGateway as any,
      { getClient: () => qdrantClient } as any,
    );

    await tenantContext.run({ organizationId: 'org-b', userId: 'u-b' }, async () => {
      await service.ingestResume('u-b', 'AI Agent 工程师', {
        name: '张候选',
        skills: ['TypeScript', 'LangGraph'],
        experience: ['5 年架构经验'],
        projects: ['多角色面试平台'],
        rawText: '张候选 TypeScript LangGraph 多角色面试平台',
      } as any);

      const hitsB = await service.searchByUser('u-b', 3);
      expect(hitsB).toHaveLength(1);
      expect(hitsB[0].name).toBe('张候选');
      expect(hitsB[0].skills).toContain('LangGraph');
    });

    // Tenant A must NOT see Tenant B's resume even with same userId
    await tenantContext.run({ organizationId: 'org-a', userId: 'u-b' }, async () => {
      const hitsA = await service.searchByUser('u-b', 3);
      expect(hitsA).toHaveLength(0);
    });
  });

  it('marks legacy mid-session interviews without snapshot as UNRECOVERABLE_LEGACY on GET /interview/:id', async () => {
    const prisma: any = {
      interview: {
        findFirst: jest.fn(async () => ({
          id: 'iv-legacy-1',
          userId: 'u-1',
          status: 'IN_PROGRESS',
          resumeConfirmed: true,
          messages: [{ id: 'm1', role: 'assistant', content: '旧题目' }],
          report: null,
          sessionSnapshot: null,
        })),
      },
    };
    const resumeRag: any = { searchByUser: jest.fn(async () => []) };
    const questionPresentation: any = { readCurrent: jest.fn(async () => null) };
    const interviewLab: any = {
      bindSessionSnapshot: jest.fn(async () => {
        throw new ConflictException('Interview 历史回合缺少可用 AgentVersion');
      }),
    };

    const controller = new InterviewLifecycleController(
      {} as any, // agent
      {} as any, // multiAgent
      prisma,    // prisma
      {} as any, // memory
      resumeRag, // resumeRag
      {} as any, // evaluation
      {} as any, // training
      {} as any, // usage
      {} as any, // questionConfirmation
      questionPresentation, // questionPresentation
      undefined, // redis
      interviewLab, // interviewLab
    );

    const res = await controller.getInterview('iv-legacy-1', { user: { userId: 'u-1' } });
    expect(res.recoveryStatus).toBe('UNRECOVERABLE_LEGACY');
  });

  it('retries DeepseekProvider streamChat transparently on pre-first-byte 503 upstream_busy and never retries after emitting', async () => {
    const provider = new DeepseekProvider(
      new ConfigService({ deepseek: { apiKey: 'test-key', baseUrl: 'https://example.invalid/v1', model: 'deepseek-test' } }),
    );
    provider['sleep'] = jest.fn(async () => undefined);
    const busyErr = Object.assign(new Error('The service is busy right now'), {
      status: 503,
      error: { code: 'upstream_busy', retry_after_s: 2 },
    });

    let calls = 0;
    provider['client'] = {
      chat: {
        completions: {
          create: jest.fn(async () => {
            calls += 1;
            if (calls === 1) throw busyErr;
            return (async function* () {
              yield { choices: [{ delta: { content: '第一段' }, finish_reason: null }] };
              yield { choices: [{ delta: { content: '第二段' }, finish_reason: 'stop' }] };
            })();
          }),
        },
      },
    } as any;

    const chunks: string[] = [];
    for await (const c of provider.streamChat({ messages: [{ role: 'user', content: 'hi' }] })) {
      if (c.content) chunks.push(c.content);
    }
    expect(calls).toBe(2);
    expect(provider['sleep']).toHaveBeenCalledWith(2000);
    expect(chunks.join('')).toBe('第一段第二段');

    // Once a token has emitted, mid-stream 503 must NOT retry or duplicate tokens
    let midCalls = 0;
    provider['client'] = {
      chat: {
        completions: {
          create: jest.fn(async () => {
            midCalls += 1;
            return (async function* () {
              yield { choices: [{ delta: { content: '半截' }, finish_reason: null }] };
              throw busyErr;
            })();
          }),
        },
      },
    } as any;

    await expect(async () => {
      for await (const _c of provider.streamChat({ messages: [{ role: 'user', content: 'hi' }] })) {
        // consume
      }
    }).rejects.toThrow(/busy/);
    expect(midCalls).toBe(1);
  });
});
