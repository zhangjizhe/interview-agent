import { RuntimeAdapterRegistry } from './runtime-adapter.registry';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { AgentRuntimeService } from './agent-runtime.service';
import { RuntimeDeadlineExceededError, RuntimeProviderResultUnknownError } from './runtime-event';

jest.mock('../../infra/prisma/prisma.service', () => ({
  PrismaService: class PrismaService {},
}));

jest.mock('../agent/multi-agent.service', () => ({
  MultiAgentService: class MultiAgentService {},
}));

jest.mock('./trace-event.service', () => ({
  TraceEventService: class TraceEventService {},
}));

function createPrismaMock() {
  return {
    workspace: {
      upsert: jest.fn().mockResolvedValue({ id: 'workspace-1' }),
    },
    agent: {
      findFirst: jest.fn(),
    },
    agentVersion: {
      findFirst: jest.fn(),
    },
    run: {
      create: jest.fn(),
      update: jest.fn(),
      findMany: jest.fn(),
      findFirst: jest.fn(),
    },
  };
}

function createTraceMock() {
  return {
    append: jest.fn().mockResolvedValue({ id: 'trace-1' }),
    list: jest.fn(),
    exportJsonl: jest.fn(),
  };
}

function createTraceBundleMock() {
  return {
    buildBundle: jest.fn(),
  };
}

const publishedInterviewVersion = {
  id: 'version-1',
  version: '1.0.0',
  status: 'PUBLISHED',
  runtimeConfig: { adapter: 'interview-multi-agent' },
  systemPrompt: '已批准策略',
};

describe('AgentRuntimeService', () => {
  it('retains returned usage and estimated cost when invalid output makes the Run fail', async () => {
    const prisma: any = createPrismaMock(); prisma.agent.findFirst.mockResolvedValue({ id: 'agent-1', currentVersion: publishedInterviewVersion });
    prisma.run.create.mockResolvedValue({ id: 'run-1' }); prisma.run.update.mockResolvedValue({ id: 'run-1', status: 'FAILED' });
    const tokenUsage = { promptTokens: 4, completionTokens: 2, totalTokens: 6, calls: 1, models: ['synthetic'] };
    const multi = { isEnabled: () => true, run: jest.fn().mockResolvedValue({ output: [], tokenUsage, estimatedCostCny: 0.012 }) };
    const service = new AgentRuntimeService(prisma, multi as any, createTraceMock() as any, createTraceBundleMock() as any);
    await expect(service.runAgent('user-1', 'agent-1', { input: { message: 'Synthetic input' } })).rejects.toThrow('运行适配器最终输出无效');
    expect(prisma.run.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'FAILED', tokenUsage, estimatedCost: 0.012 }) }));
    expect(multi.run).toHaveBeenCalledTimes(1);
  });

  it.each([{}, { response: 42 }, { output: [] }, { output: { response: false } }])('does not complete a malformed adapter result %j', async result => {
    const prisma: any = createPrismaMock();
    prisma.agent.findFirst.mockResolvedValue({ id: 'agent-1', currentVersion: publishedInterviewVersion });
    prisma.run.create.mockResolvedValue({ id: 'run-1' }); prisma.run.update.mockResolvedValue({ id: 'run-1', status: 'FAILED' });
    const multi = { isEnabled: () => true, run: jest.fn().mockResolvedValue(result) }; const trace = createTraceMock();
    const service = new AgentRuntimeService(prisma, multi as any, trace as any, createTraceBundleMock() as any);
    await expect(service.runAgent('user-1', 'agent-1', { input: { message: 'Synthetic input' } })).rejects.toThrow('运行适配器最终输出无效');
    expect(prisma.run.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'FAILED' }) }));
    expect(prisma.run.update.mock.calls.some((call: any) => call[0].data.status === 'COMPLETED')).toBe(false);
    expect(multi.run).toHaveBeenCalledTimes(1);
  });

  it.each(['synthetic-one', 'synthetic-two'])('dispatches %s through the injected registry while retaining Run lifecycle ownership', async id => {
    const prisma: any = createPrismaMock();
    prisma.agent.findFirst.mockResolvedValue({ id: 'agent-1', currentVersion: { ...publishedInterviewVersion, runtimeConfig: { adapter: id } } });
    prisma.run.create.mockResolvedValue({ id: 'run-1' });
    prisma.run.update.mockImplementation(async ({ data }: any) => ({ id: 'run-1', ...data }));
    const execute = jest.fn().mockResolvedValue({ response: 'Synthetic registered response' });
    const registry = new RuntimeAdapterRegistry([{ manifest: { id, mode: 'legacy', capabilities: ['message'] }, prepare: async () => ({ ready: true }), execute }]);
    const legacy = { isEnabled: jest.fn(), run: jest.fn() };
    const service = new AgentRuntimeService(prisma, legacy as any, createTraceMock() as any, createTraceBundleMock() as any, undefined, registry);
    const result = await service.runAgent('user-1', 'agent-1', { input: { message: 'Synthetic input' } });
    expect(result.status).toBe('COMPLETED');
    expect(result.output.response).toBe('Synthetic registered response');
    expect(execute).toHaveBeenCalledWith(expect.objectContaining({ userId: 'user-1', workspaceId: 'workspace-1', run: { id: 'run-1' }, prepared: { ready: true } }));
    expect(legacy.run).not.toHaveBeenCalled();
  });
  it('rejects unknown adapters before creating a Run or invoking the engine', async () => {
    const prisma: any = createPrismaMock();
    prisma.agent.findFirst.mockResolvedValue({ id: 'agent-1', currentVersion: { ...publishedInterviewVersion, runtimeConfig: { adapter: 'unknown-engine' } } });
    const legacy = { isEnabled: jest.fn(), run: jest.fn() };
    const service = new AgentRuntimeService(prisma, legacy as any, createTraceMock() as any, createTraceBundleMock() as any);
    await expect(service.runAgent('user-1', 'agent-1', { input: { message: 'Synthetic input' } })).rejects.toThrow('未知运行适配器');
    expect(prisma.run.create).not.toHaveBeenCalled(); expect(legacy.run).not.toHaveBeenCalled();
  });

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('执行已发布版本，透传评测缓存策略并写入开始与完成 Trace', async () => {
    const prisma: any = createPrismaMock();
    prisma.agent.findFirst.mockResolvedValue({
      id: 'agent-1',
      currentVersion: publishedInterviewVersion,
    });
    prisma.run.create.mockResolvedValue({ id: 'run-1' });
    prisma.run.update.mockResolvedValue({ id: 'run-1', status: 'COMPLETED' });
    const multiAgent = {
      isEnabled: jest.fn().mockReturnValue(true),
      run: jest.fn().mockResolvedValue({
        response: '面试回答',
        intent: 'mock_interview',
        plan: [],
        pastSteps: [],
        steps: 0,
        threadId: 'run-1',
        tokenUsage: { promptTokens: 10, completionTokens: 5, totalTokens: 15, calls: 1, models: ['qwen-plus'] },
        estimatedCostCny: 0.0001,
        pricing: { source: 'configured-conservative-estimate' },
      }),
    };
    const trace = createTraceMock();
    const service = new AgentRuntimeService(
      prisma,
      multiAgent as any,
      trace as any,
      createTraceBundleMock() as any,
    );

    const result = await service.runAgent('user-a', 'agent-1', {
      input: { message: '请开始面试' },
    }, { bypassSemanticCache: true });

    expect(result).toMatchObject({ id: 'run-1', status: 'COMPLETED' });
    expect(multiAgent.run).toHaveBeenCalledWith(
      '请开始面试',
      'run-1',
      [],
      '已批准策略',
      { bypassSemanticCache: true },
    );
    expect(trace.append).toHaveBeenCalledTimes(2);
    expect(prisma.run.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'run-1' },
        data: expect.objectContaining({
          status: 'COMPLETED',
          tokenUsage: expect.objectContaining({ totalTokens: 15 }),
          estimatedCost: 0.0001,
        }),
      }),
    );
  });

  it('运行时未启用时将 Run 标记失败并写入失败 Trace', async () => {
    const prisma: any = createPrismaMock();
    prisma.agent.findFirst.mockResolvedValue({
      id: 'agent-1',
      currentVersion: publishedInterviewVersion,
    });
    prisma.run.create.mockResolvedValue({ id: 'run-1' });
    prisma.run.update.mockResolvedValue({ id: 'run-1', status: 'FAILED' });
    const multiAgent = {
      isEnabled: jest.fn().mockReturnValue(false),
      run: jest.fn(),
    };
    const trace = createTraceMock();
    const service = new AgentRuntimeService(
      prisma,
      multiAgent as any,
      trace as any,
      createTraceBundleMock() as any,
    );

    await expect(
      service.runAgent('user-a', 'agent-1', { input: { message: '请开始面试' } }),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(prisma.run.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'FAILED' }),
      }),
    );
    expect(trace.append).toHaveBeenCalledTimes(2);
  });

  it('拒绝访问不属于当前 Workspace 的 Agent', async () => {
    const prisma: any = createPrismaMock();
    prisma.agent.findFirst.mockResolvedValue(null);
    const multiAgent = {
      isEnabled: jest.fn(),
      run: jest.fn(),
    };
    const service = new AgentRuntimeService(
      prisma,
      multiAgent as any,
      createTraceMock() as any,
      createTraceBundleMock() as any,
    );

    await expect(
      service.runAgent('user-a', 'foreign-agent', { input: { message: '请开始面试' } }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.run.create).not.toHaveBeenCalled();
  });

  it('草稿版本只能通过显式的发布前评测选项运行', async () => {
    const prisma: any = createPrismaMock();
    prisma.agent.findFirst.mockResolvedValue({
      id: 'agent-1',
      currentVersion: publishedInterviewVersion,
    });
    prisma.agentVersion.findFirst.mockResolvedValue({
      ...publishedInterviewVersion,
      id: 'version-draft',
      version: '1.0.1',
      status: 'DRAFT',
      systemPrompt: '候选策略',
    });
    prisma.run.create.mockResolvedValue({ id: 'run-draft' });
    prisma.run.update.mockResolvedValue({ id: 'run-draft', status: 'COMPLETED' });
    const multiAgent = {
      isEnabled: jest.fn().mockReturnValue(true),
      run: jest.fn().mockResolvedValue({
        response: '候选回答',
        plan: [],
        pastSteps: [],
        threadId: 'evaluation-1',
      }),
    };
    const service = new AgentRuntimeService(
      prisma,
      multiAgent as any,
      createTraceMock() as any,
      createTraceBundleMock() as any,
    );
    const dto = {
      agentVersionId: 'version-draft',
      application: 'agent-lab-evaluation',
      input: { message: '评测候选' },
    };

    await expect(service.runAgent('user-a', 'agent-1', dto)).rejects.toBeInstanceOf(
      ConflictException,
    );
    await expect(
      service.runAgent('user-a', 'agent-1', dto, { allowDraftVersion: true }),
    ).resolves.toMatchObject({ id: 'run-draft', status: 'COMPLETED' });
    expect(multiAgent.run).toHaveBeenCalledWith(
      '评测候选',
      'run-draft',
      [],
      '候选策略',
      { bypassSemanticCache: false },
    );
  });

  it('拒绝读取不属于当前 Workspace 的 Trace', async () => {
    const prisma: any = createPrismaMock();
    prisma.run.findFirst.mockResolvedValue(null);
    const trace = createTraceMock();
    const service = new AgentRuntimeService(
      prisma,
      { isEnabled: jest.fn(), run: jest.fn() } as any,
      trace as any,
      createTraceBundleMock() as any,
    );

    await expect(service.getTrace('user-a', 'foreign-run')).rejects.toBeInstanceOf(NotFoundException);
    expect(trace.list).not.toHaveBeenCalled();
  });

  it('builds the run envelope from the authenticated workspace and ignores caller identity fields', async () => {
    const prisma: any = createPrismaMock();
    prisma.workspace.upsert.mockResolvedValue({ id: 'workspace-1', organizationId: 'org-server' });
    prisma.agent.findFirst.mockResolvedValue({ id: 'agent-1', currentVersion: { ...publishedInterviewVersion, runtimeConfig: { adapter: 'synthetic-one' } } });
    prisma.run.create.mockResolvedValue({ id: 'run-1' });
    prisma.run.update.mockImplementation(async ({ data }: any) => ({ id: 'run-1', ...data }));
    prisma.interview = { update: jest.fn() };
    prisma.user = { update: jest.fn() };
    const seen: any[] = [];
    const execute = jest.fn(async (ctx: any) => {
      seen.push(ctx.envelope);
      expect(() => { ctx.envelope.userId = 'intruder'; }).toThrow();
      return { response: 'Synthetic registered response', status: 'CANCELLED', role: 'ADMIN' };
    });
    const registry = new RuntimeAdapterRegistry([{ manifest: { id: 'synthetic-one', mode: 'legacy', capabilities: ['message'] }, prepare: async () => undefined, execute }]);
    const service = new AgentRuntimeService(prisma, { isEnabled: jest.fn(), run: jest.fn() } as any, createTraceMock() as any, createTraceBundleMock() as any, undefined, registry);
    const result = await service.runAgent('user-1', 'agent-1', {
      application: 'agent-lab-evaluation',
      input: { message: 'Synthetic input', userId: 'intruder', organizationId: 'org-client', purpose: 'RECORDED_IMPORT', requestKey: 'client-key' },
    }, { queuedRun: undefined });
    expect(result.status).toBe('COMPLETED');
    expect(result.output).toEqual({ response: 'Synthetic registered response', intent: undefined, plan: undefined, pastSteps: undefined, steps: undefined, threadId: undefined });
    expect(seen[0]).toMatchObject({
      schemaVersion: 1, organizationId: 'org-server', workspaceId: 'workspace-1', userId: 'user-1', purpose: 'PRODUCTION',
      requestKey: null, turnId: null, parentRunId: null, capabilities: ['message'],
      agentVersionSnapshot: { id: 'version-1', scope: 'turn', persistedSession: false, fingerprints: { rubric: null } },
    });
    expect(seen[0].input.userId).toBe('intruder');
    expect(seen[0].agentVersionSnapshot.fingerprints.prompt).toMatch(/^[a-f0-9]{64}$/);
    expect(prisma.interview.update).not.toHaveBeenCalled();
    expect(prisma.user.update).not.toHaveBeenCalled();
    expect(prisma.workspace.upsert).toHaveBeenCalledWith(expect.objectContaining({ where: { slug: 'personal-user-1' } }));
    const trace = (service as any).trace.append.mock.calls.map((call: any) => call[1]);
    expect(trace[0].payload.runtimeEvent).toMatchObject({ kind: 'run.started', purpose: 'PRODUCTION', adapterId: 'synthetic-one' });
    expect(trace[1].payload.runtimeEvent).toMatchObject({ kind: 'run.completed', usageEvidenceStatus: 'unknown', finalOutputPresent: true });
    expect(trace[0].payload.runtimeEnvelope.input).toBeUndefined();
  });

  it('does not start an adapter for a recorded import', async () => {
    const prisma: any = createPrismaMock();
    prisma.agent.findFirst.mockResolvedValue({ id: 'agent-1', currentVersion: publishedInterviewVersion });
    const execute = jest.fn();
    const registry = new RuntimeAdapterRegistry([{ manifest: { id: 'interview-multi-agent', mode: 'legacy', capabilities: ['message'] }, prepare: async () => undefined, execute }]);
    const service = new AgentRuntimeService(prisma, { run: jest.fn() } as any, createTraceMock() as any, createTraceBundleMock() as any, undefined, registry);
    await expect(service.runAgent('user-1', 'agent-1', { input: { message: 'Synthetic input' } }, { purpose: 'RECORDED_IMPORT' })).rejects.toThrow('录制导入');
    expect(prisma.run.create).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
  });

  it('keeps a deadline and an unknown provider result distinguishable without completing the Run', async () => {
    const prisma: any = createPrismaMock();
    prisma.agent.findFirst.mockResolvedValue({ id: 'agent-1', currentVersion: { ...publishedInterviewVersion, runtimeConfig: { adapter: 'synthetic-one' } } });
    prisma.run.create.mockResolvedValue({ id: 'run-1' });
    prisma.run.update.mockImplementation(async ({ data }: any) => ({ id: 'run-1', ...data }));
    const trace = createTraceMock();
    const deadline = new RuntimeDeadlineExceededError('运行时限耗尽；停止后续节点');
    const unknown = new RuntimeProviderResultUnknownError('模型流未完整结束；保留在途费用证据，不自动重放', {
      tokenUsage: { promptTokens: 3, completionTokens: 1, totalTokens: 4, calls: 1 }, estimatedCostCny: 0.01,
    });
    const execute = jest.fn().mockRejectedValueOnce(deadline).mockRejectedValueOnce(unknown);
    const registry = new RuntimeAdapterRegistry([{ manifest: { id: 'synthetic-one', mode: 'legacy', capabilities: ['message'] }, prepare: async () => undefined, execute }]);
    const service = new AgentRuntimeService(prisma, { run: jest.fn() } as any, trace as any, createTraceBundleMock() as any, undefined, registry);
    await expect(service.runAgent('user-1', 'agent-1', { input: { message: 'Synthetic input' } })).rejects.toBe(deadline);
    await expect(service.runAgent('user-1', 'agent-1', { input: { message: 'Synthetic input' } })).rejects.toBe(unknown);
    expect(prisma.run.update.mock.calls.map((call: any) => call[0].data.status)).toEqual(['FAILED', 'FAILED']);
    expect(prisma.run.update.mock.calls[0][0].data.estimatedCost).toBeUndefined();
    expect(prisma.run.update.mock.calls[1][0].data).toMatchObject({ estimatedCost: 0.01, tokenUsage: { calls: 1 } });
    const events = trace.append.mock.calls.map((call: any) => call[1].payload.runtimeEvent.kind);
    expect(events).toEqual(['run.started', 'run.deadline_exceeded', 'run.started', 'provider.result_unknown']);
  });

  it('labels an explicit evaluation purpose even when the draft flag is also set', async () => {
    const prisma: any = createPrismaMock();
    prisma.agent.findFirst.mockResolvedValue({ id: 'agent-1', currentVersion: publishedInterviewVersion });
    prisma.agentVersion.findFirst.mockResolvedValue({ ...publishedInterviewVersion, id: 'version-draft', status: 'DRAFT' });
    prisma.run.create.mockResolvedValue({ id: 'run-draft' });
    prisma.run.update.mockResolvedValue({ id: 'run-draft', status: 'COMPLETED' });
    const trace = createTraceMock();
    const multi = { isEnabled: () => true, run: jest.fn().mockResolvedValue({ response: 'Synthetic draft' }) };
    const service = new AgentRuntimeService(prisma, multi as any, trace as any, createTraceBundleMock() as any);
    await service.runAgent('user-1', 'agent-1', { agentVersionId: 'version-draft', application: 'agent-lab-evaluation', input: { message: 'Synthetic input' } }, { allowDraftVersion: true, purpose: 'EVALUATION' });
    expect(trace.append.mock.calls[0][1].payload.runtimeEvent.purpose).toBe('EVALUATION');
    expect(trace.append.mock.calls[0][1].payload.runtimeEnvelope.purpose).toBe('EVALUATION');
  });
});
