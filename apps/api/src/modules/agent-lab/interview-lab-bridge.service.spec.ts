jest.mock('../../infra/prisma/prisma.service', () => ({
  PrismaService: class PrismaService {},
}));

jest.mock('./application.service', () => ({
  ApplicationService: class ApplicationService {},
}));

jest.mock('./agent-runtime.service', () => ({
  AgentRuntimeService: class AgentRuntimeService {},
}));

import { InterviewLabBridgeService } from './interview-lab-bridge.service';

describe('InterviewLabBridgeService', () => {
  function makePrisma() {
    const snapshots = new Map<string, any>();
    return {
      applicationRun: {
        create: jest.fn().mockResolvedValue({ id: 'link-1' }),
        findFirst: jest.fn().mockResolvedValue(null),
      },
      agentVersion: {
        findFirst: jest.fn().mockResolvedValue(null),
      },
      interviewSessionSnapshot: {
        findFirst: jest.fn(async ({ where }: any) => snapshots.get(where.interviewId) ?? null),
        create: jest.fn(async ({ data }: any) => {
          const row = { id: `snap-${snapshots.size + 1}`, createdAt: new Date(), ...data };
          snapshots.set(data.interviewId, row);
          return row;
        }),
      },
    };
  }

  it('为 Interview 回合创建带 externalSessionId 的 Lab Run 关联', async () => {
    const applications = {
      bootstrapInterviewApplication: jest.fn().mockResolvedValue({
        id: 'application-1',
        agentId: 'agent-1',
        agent: {
          currentVersion: {
            id: 'version-1',
            version: '1.0.0',
            status: 'PUBLISHED',
            systemPrompt: '只问与目标岗位相关的问题。',
          },
        },
      }),
    };
    const runtime = {
      startExternalRun: jest.fn().mockResolvedValue({ id: 'run-1', agentVersionId: 'version-1' }),
      completeExternalRun: jest.fn(),
      failExternalRun: jest.fn(),
    };
    const prisma: any = makePrisma();
    const service = new InterviewLabBridgeService(applications as any, runtime as any, prisma);

    const result = await service.startTurn(
      'user-a',
      { id: 'interview-1', position: '后端工程师', level: 'P6' },
      '请开始第一题',
    );

    expect(runtime.startExternalRun).toHaveBeenCalledWith(
      'user-a',
      'agent-1',
      expect.objectContaining({
        agentVersionId: 'version-1',
        application: 'interview',
        externalRunId: 'interview-1',
        input: expect.objectContaining({ message: '请开始第一题', position: '后端工程师' }),
      }),
      expect.objectContaining({ applicationId: 'application-1', adapterId: 'interview-turn', requestedAdapterId: 'legacy-sse-bridge', persistedSession: true }),
    );
    expect(prisma.applicationRun.create).toHaveBeenCalledWith({
      data: {
        applicationId: 'application-1',
        runId: 'run-1',
        externalSessionId: 'interview-1',
      },
    });
    expect(result).toMatchObject({
      id: 'run-1',
      approvedPolicy: '只问与目标岗位相关的问题。',
      agentVersion: { id: 'version-1', version: '1.0.0' },
    });
  });

  function fixture(currentVersion: any = { id: 'version-1', version: '1.0.0', status: 'PUBLISHED', systemPrompt: 'Approved policy' }) {
    const application = { id: 'application-1', agentId: 'agent-1', agent: { currentVersion } };
    const applications = { bootstrapInterviewApplication: jest.fn().mockResolvedValue(application) };
    const runtime = { startExternalRun: jest.fn().mockResolvedValue({ id: 'run-1', agentVersionId: 'version-1' }), failExternalRun: jest.fn().mockResolvedValue({ status: 'FAILED' }) };
    const prisma: any = makePrisma();
    return { application, applications, runtime, prisma, service: new InterviewLabBridgeService(applications as any, runtime as any, prisma as any) };
  }
  const interview = { id: 'interview-1', position: 'Backend', level: 'P6' };

  it('pins policy and Run to the original published snapshot during concurrent publication', async () => {
    const f = fixture();
    f.runtime.startExternalRun.mockImplementation(async (_user: any, _agent: any, dto: any) => {
      // Publication changes after bootstrap and before the runtime resolves.
      Object.assign(f.application.agent.currentVersion, { id: 'version-2', version: '2.0.0', systemPrompt: 'New policy' });
      return { id: 'run-1', agentVersionId: dto.agentVersionId };
    });
    const result = await f.service.startTurn('user-a', interview, 'Start');
    expect(f.runtime.startExternalRun).toHaveBeenCalledWith('user-a', 'agent-1', expect.objectContaining({ agentVersionId: 'version-1' }), expect.objectContaining({ adapterId: 'interview-turn' }));
    expect(result).toMatchObject({ agentVersionId: 'version-1', approvedPolicy: 'Approved policy', agentVersion: { id: 'version-1', version: '1.0.0' } });
    expect(f.runtime.failExternalRun).not.toHaveBeenCalled();
  });

  it.each([null, { id: 'draft-1', status: 'DRAFT', systemPrompt: 'Unapproved' }])('rejects an absent or draft snapshot before creating a Run (%j)', async version => {
    const f = fixture(version);
    await expect(f.service.startTurn('user-a', interview, 'Start')).rejects.toThrow('已发布');
    expect(f.runtime.startExternalRun).not.toHaveBeenCalled();
    expect(f.prisma.applicationRun.create).not.toHaveBeenCalled();
  });

  it('fails a mismatched Run and does not associate it with the application', async () => {
    const f = fixture();
    f.runtime.startExternalRun.mockResolvedValue({ id: 'run-1', agentVersionId: 'version-2' });
    await expect(f.service.startTurn('user-a', interview, 'Start')).rejects.toThrow('快照不一致');
    expect(f.runtime.failExternalRun).toHaveBeenCalledWith('run-1', 'Interview Lab Run 版本与已发布策略快照不一致', expect.objectContaining({ adapterId: 'interview-turn', kind: 'run.failed' }));
    expect(f.prisma.applicationRun.create).not.toHaveBeenCalled();
  });

  it('fails the created Run when persisting the application association fails', async () => {
    const f = fixture();
    f.prisma.applicationRun.create.mockRejectedValue(new Error('Synthetic association unavailable'));
    await expect(f.service.startTurn('user-a', interview, 'Start')).rejects.toThrow('Synthetic association unavailable');
    expect(f.runtime.failExternalRun).toHaveBeenCalledWith('run-1', 'Synthetic association unavailable', expect.objectContaining({ adapterId: 'interview-turn', kind: 'run.failed' }));
  });

  it('rejects an unknown application adapter before creating a Run or writing interview state', async () => {
    const f = fixture();
    f.application.config = { adapter: 'untrusted-plugin' };
    f.prisma.interview = { update: jest.fn() };
    await expect(f.service.startTurn('user-a', interview, 'Start')).rejects.toThrow('未知应用适配器');
    expect(f.runtime.startExternalRun).not.toHaveBeenCalled();
    expect(f.prisma.applicationRun.create).not.toHaveBeenCalled();
    expect(f.prisma.interview.update).not.toHaveBeenCalled();
  });

  it('records only the assistant response and does not apply an adapter status or permission', async () => {
    const f = fixture();
    f.runtime.completeExternalRun = jest.fn().mockResolvedValue({ id: 'run-1', status: 'COMPLETED' });
    f.prisma.interview = { update: jest.fn() };
    await f.service.completeTurn('run-1', 'Synthetic answer');
    expect(f.runtime.completeExternalRun).toHaveBeenCalledWith('run-1', { response: 'Synthetic answer' }, { adapterId: 'interview-turn' });
    expect(f.prisma.interview.update).not.toHaveBeenCalled();
    await expect(f.service.completeTurn('run-1', 12 as any)).rejects.toThrow('回合输出无效');
    expect(f.runtime.completeExternalRun).toHaveBeenCalledTimes(1);
  });

  it('reuses the persisted session snapshot on subsequent turns even after a newer version is published', async () => {
    const f = fixture();
    await f.service.bindSessionSnapshot('user-a', 'interview-1');
    Object.assign(f.application.agent.currentVersion, { id: 'version-2', version: '2.0.0', systemPrompt: 'New policy v2' });

    const turn = await f.service.startTurn('user-a', interview, 'Next turn');
    expect(f.applications.bootstrapInterviewApplication).toHaveBeenCalledTimes(1);
    expect(f.runtime.startExternalRun).toHaveBeenCalledWith(
      'user-a',
      'agent-1',
      expect.objectContaining({ agentVersionId: 'version-1' }),
      expect.objectContaining({ persistedSession: true }),
    );
    expect(turn).toMatchObject({ approvedPolicy: 'Approved policy', agentVersion: { id: 'version-1', version: '1.0.0' } });
  });

  it('returns the existing snapshot when concurrent bindSessionSnapshot hits a unique constraint race', async () => {
    const f = fixture();
    const existing = {
      id: 'snap-existing',
      interviewId: 'interview-1',
      applicationId: 'application-1',
      agentId: 'agent-1',
      agentVersionId: 'version-1',
      version: '1.0.0',
      adapterId: 'legacy-sse-bridge',
      systemPrompt: 'Existing policy',
      fingerprints: null,
      createdAt: new Date(),
    };
    f.prisma.interviewSessionSnapshot.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(existing);
    f.prisma.interviewSessionSnapshot.create.mockRejectedValueOnce(Object.assign(new Error('Unique violation'), { code: 'P2002' }));

    const result = await f.service.bindSessionSnapshot('user-a', 'interview-1');
    expect(result).toBe(existing);
  });

  it('backfills a legacy interview from its earliest ApplicationRun version instead of current published v2', async () => {
    const f = fixture({ id: 'version-2', version: '2.0.0', status: 'PUBLISHED', systemPrompt: 'Current policy v2' });
    f.prisma.applicationRun.findFirst.mockResolvedValueOnce({
      runId: 'run-legacy-1',
      run: { agentVersionId: 'version-1' },
    });
    f.prisma.agentVersion.findFirst.mockResolvedValueOnce({
      id: 'version-1',
      version: '1.0.0',
      status: 'ARCHIVED',
      systemPrompt: 'Legacy policy v1',
      runtimeConfig: { adapter: 'interview-multi-agent' },
      modelConfig: null,
      toolBindings: null,
      knowledgeBindings: null,
      memoryBindings: null,
    });

    const bound = await f.service.bindSessionSnapshot('user-a', 'interview-legacy');
    expect(f.prisma.applicationRun.findFirst).toHaveBeenCalledWith({
      where: { externalSessionId: 'interview-legacy' },
      orderBy: { createdAt: 'asc' },
      select: { runId: true, run: { select: { agentVersionId: true } } },
    });
    expect(bound).toMatchObject({
      interviewId: 'interview-legacy',
      agentVersionId: 'version-1',
      version: '1.0.0',
      systemPrompt: 'Legacy policy v1',
    });
  });

  it('backfills a legacy interview even when its historical AgentVersion is ARCHIVED', async () => {
    const f = fixture({ id: 'version-2', version: '2.0.0', status: 'PUBLISHED', systemPrompt: 'Current policy v2' });
    f.prisma.applicationRun.findFirst.mockResolvedValueOnce({
      runId: 'run-legacy-archived',
      run: { agentVersionId: 'version-1' },
    });
    f.prisma.agentVersion.findFirst.mockResolvedValueOnce({
      id: 'version-1',
      version: '1.0.0',
      status: 'ARCHIVED',
      systemPrompt: 'Archived legacy policy v1',
      runtimeConfig: { adapter: 'interview-multi-agent' },
      modelConfig: null,
      toolBindings: null,
      knowledgeBindings: null,
      memoryBindings: null,
    });

    const bound = await f.service.bindSessionSnapshot('user-a', 'interview-legacy-archived');
    expect(bound).toMatchObject({
      interviewId: 'interview-legacy-archived',
      agentVersionId: 'version-1',
      version: '1.0.0',
      systemPrompt: 'Archived legacy policy v1',
    });
  });

  it('fails with ConflictException instead of binding current when historical ApplicationRun version is missing', async () => {
    const f = fixture({ id: 'version-2', version: '2.0.0', status: 'PUBLISHED', systemPrompt: 'Current policy v2' });
    f.prisma.applicationRun.findFirst.mockResolvedValueOnce({
      runId: 'run-legacy-1',
      run: { agentVersionId: 'version-missing' },
    });
    f.prisma.agentVersion.findFirst.mockResolvedValueOnce(null);

    await expect(f.service.bindSessionSnapshot('user-a', 'interview-legacy')).rejects.toThrow('回填会话快照');
    expect(f.prisma.interviewSessionSnapshot.create).not.toHaveBeenCalled();
  });
});
