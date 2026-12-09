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
import { InterviewLifecycleController } from '../modules/interview/controllers/interview-lifecycle.controller';
import { tenantContext } from '../modules/organizations/tenant-context';
import { MilvusClient } from '@zilliz/milvus2-sdk-node';
import { QuestionVectorIndexService } from '../modules/interview/services/question-vector-index.service';

describe('Resilience & Pipeline Recovery Contracts', () => {
  const prevBackend = process.env.MEMORY_VECTOR_BACKEND;

  afterEach(() => {
    if (prevBackend === undefined) delete process.env.MEMORY_VECTOR_BACKEND;
    else process.env.MEMORY_VECTOR_BACKEND = prevBackend;
  });

  it('does not open Milvus SDK clients while API services are constructed', () => {
    jest.clearAllMocks();
    const config = new ConfigService({ qwen: { apiKey: 'test-only' } });

    new ResumeRAGService(config);
    new QuestionVectorIndexService(config, {} as any);

    expect(MilvusClient).not.toHaveBeenCalled();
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
});
