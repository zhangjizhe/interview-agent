import { AgentTeamRuntimeService, TeamStreamEvent } from './agent-team-runtime.service';
import { validateAgentTeamDefinition } from './agent-team.contract';
import { LabOperationRecorder } from './lab-operation-recorder.service';

function createInMemoryHarness() {
  const sessions = new Map<string, any>();
  const redisLists = new Map<string, string[]>();
  let seqId = 1;

  const teamConfig = {
    adapter: 'agent-team-v1',
    maxTurns: 3,
    maxStepsPerTurn: 6,
    maxEstimatedCostCny: 2.0,
    maxDurationMs: 60000,
    entryRoleId: 'hr',
    initialState: { difficulty: 3, lastScore: null },
    roles: [
      {
        id: 'hr',
        label: 'HR 简历分析',
        agentVersionId: 'ver-hr',
        outputMode: 'json',
        outputFields: ['candidateLevel', 'topicPool'],
        fallbackPatch: { candidateLevel: 'mid', topicPool: 'general' },
      },
      {
        id: 'interviewer',
        label: '技术面试官',
        agentVersionId: 'ver-interviewer',
        awaitUserInput: true,
        outputMode: 'text',
      },
      {
        id: 'evaluator',
        label: '专业测评员',
        agentVersionId: 'ver-evaluator',
        outputMode: 'json',
        outputFields: ['lastScore', 'weakness'],
        fallbackPatch: { lastScore: 70, weakness: 'guardrail-default' },
      },
    ],
    transitions: [
      { fromRoleId: 'hr', when: { op: 'always' }, toRoleId: 'interviewer' },
      { fromRoleId: 'interviewer', when: { op: 'always' }, toRoleId: 'evaluator' },
      {
        fromRoleId: 'evaluator',
        when: { field: 'lastScore', op: 'lt', value: 60 },
        toRoleId: 'interviewer',
        stateUpdates: [{ field: 'difficulty', op: 'clampAdd', value: -1, min: 1, max: 5 }],
      },
      {
        fromRoleId: 'evaluator',
        when: { field: 'lastScore', op: 'gte', value: 85 },
        toRoleId: 'interviewer',
        stateUpdates: [{ field: 'difficulty', op: 'clampAdd', value: 1, min: 1, max: 5 }],
      },
      {
        fromRoleId: 'evaluator',
        when: { op: 'always' },
        toRoleId: 'interviewer',
      },
    ],
  };

  const versionMap: Record<string, any> = {
    'ver-team': { id: 'ver-team', agentId: 'agent-team', runtimeConfig: teamConfig },
    'ver-hr': { id: 'ver-hr', systemPrompt: '分析简历', modelConfig: { provider: 'deepseek', maxTokens: 256, temperature: 0.1 } },
    'ver-interviewer': { id: 'ver-interviewer', systemPrompt: '根据难度提问', modelConfig: { provider: 'deepseek', maxTokens: 512, temperature: 0.3 } },
    'ver-evaluator': { id: 'ver-evaluator', systemPrompt: '给回答打分', modelConfig: { provider: 'deepseek', maxTokens: 256, temperature: 0.1 } },
  };

  const prisma: any = {
    agent: {
      findFirst: jest.fn(async () => ({
        id: 'agent-team',
        workspaceId: 'ws-1',
        currentVersion: versionMap['ver-team'],
      })),
    },
    agentVersion: {
      findFirst: jest.fn(async ({ where }: any) => versionMap[where.id] || null),
    },
    labOperationLog: {
      create: jest.fn(async ({ data }: any) => ({ id: 'op-1', ...data })),
    },
    agentTeamSession: {
      create: jest.fn(async ({ data }: any) => {
        const record = { id: `sess-${seqId++}`, createdAt: new Date(), updatedAt: new Date(), ...data };
        sessions.set(record.id, record);
        return record;
      }),
      findFirst: jest.fn(async ({ where }: any) => {
        const s = sessions.get(where.id);
        if (!s || s.createdByUserId !== where.createdByUserId) return null;
        return s;
      }),
      findUniqueOrThrow: jest.fn(async ({ where }: any) => {
        const s = sessions.get(where.id);
        if (!s) throw new Error('Not found');
        return s;
      }),
      update: jest.fn(async ({ where, data }: any) => {
        const existing = sessions.get(where.id);
        const updated = { ...existing, ...data, updatedAt: new Date() };
        sessions.set(where.id, updated);
        return updated;
      }),
    },
  };

  const redis: any = {
    getClient: () => ({
      rpush: async (key: string, val: string) => {
        const list = redisLists.get(key) || [];
        list.push(val);
        redisLists.set(key, list);
        return list.length;
      },
      ltrim: async () => 'OK',
      expire: async () => 1,
      lrange: async (key: string) => redisLists.get(key) || [],
    }),
  };

  const gateway: any = {
    chat: jest.fn(),
    streamChat: jest.fn(),
  };

  const pricing: any = {
    estimateCall: jest.fn(() => ({ status: 'available', totalCny: 0.01 })),
  };

  const credits: any = {
    reserveCredits: jest.fn(async () => ({ reused: false })),
    settleCredits: jest.fn(async () => ({ reused: false })),
    refundCredits: jest.fn(async () => ({ reused: false })),
  };

  const service = new AgentTeamRuntimeService(
    prisma,
    gateway,
    pricing,
    redis,
    undefined,
    credits,
    new LabOperationRecorder(prisma),
  );
  return { service, prisma, gateway, sessions, redisLists, credits };
}

describe('AgentTeamRuntimeService (agent-team-v1 stateful cyclic workflow)', () => {
  it('validates contract and rejects invalid adapter or missing entryRoleId', () => {
    expect(() => validateAgentTeamDefinition({ adapter: 'bad' })).toThrow(/仅支持 agent-team-v1/);
    expect(() =>
      validateAgentTeamDefinition({
        adapter: 'agent-team-v1',
        maxTurns: 5,
        maxEstimatedCostCny: 1,
        maxDurationMs: 10000,
        entryRoleId: 'missing',
        roles: [{ id: 'hr', label: 'HR', agentVersionId: 'v1' }],
        transitions: [],
      }),
    ).toThrow(/entryRoleId/);
  });

  it('runs HR -> Interviewer (pause) -> Evaluator (low score) -> lowers difficulty -> loops back to Interviewer, and supports L1+L2 resume', async () => {
    const h = createInMemoryHarness();
    // 1) HR outputs JSON level & topicPool
    h.gateway.chat.mockResolvedValueOnce({
      content: '{"candidateLevel":"senior","topicPool":"distributed-sse"}',
      usage: { promptTokens: 100, completionTokens: 30 },
      provider: 'deepseek',
      model: 'deepseek-chat',
    });
    // 2) Interviewer streams first question at difficulty=3
    h.gateway.streamChat.mockImplementationOnce(async function* () {
      yield { content: '请讲讲高并发 SSE 的' };
      yield { content: '断流续传设计？', usage: { promptTokens: 120, completionTokens: 25 }, provider: 'deepseek', model: 'deepseek-chat' };
    });

    const events1: TeamStreamEvent[] = [];
    const paused = await h.service.startSession(
      'user-1',
      { agentId: 'agent-team', initialInput: '候选人简历：10年前端与AI全栈经验' },
      (e) => { events1.push(e); },
    );

    expect(paused.status).toBe('WAITING_INPUT');
    expect(paused.currentRoleId).toBe('interviewer');
    expect(paused.state).toMatchObject({ candidateLevel: 'senior', topicPool: 'distributed-sse', difficulty: 3 });
    expect(events1.some((e) => e.type === 'delta' && e.text?.includes('高并发 SSE'))).toBe(true);
    expect(events1.at(-1)?.type).toBe('await_input');

    const disconnectSeq = paused.checkpointSeq;

    // 3) Candidate submits weak answer -> Evaluator returns lastScore=45 -> difficulty clamps 3 -> 2 -> loops back to Interviewer!
    h.gateway.chat.mockResolvedValueOnce({
      content: '{"lastScore":45,"weakness":"未说明Last-Event-ID"}',
      usage: { promptTokens: 150, completionTokens: 28 },
      provider: 'deepseek',
      model: 'deepseek-chat',
    });
    h.gateway.streamChat.mockImplementationOnce(async function* () {
      yield { content: '没关系，我们降一点难度：先说说 SSE 和普通 HTTP 请求的区别？', usage: { promptTokens: 140, completionTokens: 30 }, provider: 'deepseek', model: 'deepseek-chat' };
    });

    const resumed = await h.service.submitTurn('user-1', paused.id, '我不太清楚续传细节');
    expect(resumed.status).toBe('WAITING_INPUT');
    expect(resumed.currentRoleId).toBe('interviewer');
    expect(resumed.state).toMatchObject({ lastScore: 45, difficulty: 2, turnCount: 1 });

    // 4) Simulate network drop & reconnect: L1 Postgres snapshot + L2 Redis incremental replay after disconnectSeq
    const restored = await h.service.getSession('user-1', paused.id);
    expect(restored.state).toMatchObject({ difficulty: 2, lastScore: 45 });
    expect(Array.isArray(restored.history)).toBe(true);
    expect((restored.history as any[]).length).toBeGreaterThanOrEqual(4);

    const missedEvents = await h.service.readEventsSince('user-1', paused.id, disconnectSeq);
    expect(missedEvents.length).toBeGreaterThan(0);
    expect(missedEvents.every((e) => e.seq > disconnectSeq)).toBe(true);
    expect(missedEvents.some((e) => e.type === 'delta' && e.text?.includes('降一点难度'))).toBe(true);
  });

  it('applies structured output guardrail fallbackPatch when Evaluator repeatedly returns malformed JSON', async () => {
    const h = createInMemoryHarness();
    h.gateway.chat.mockResolvedValueOnce({
      content: '{"candidateLevel":"mid","topicPool":"frontend"}',
      usage: { promptTokens: 50, completionTokens: 20 },
      provider: 'deepseek',
      model: 'deepseek-chat',
    });
    h.gateway.streamChat.mockImplementationOnce(async function* () {
      yield { content: '问题1', usage: { promptTokens: 50, completionTokens: 10 }, provider: 'deepseek', model: 'deepseek-chat' };
    });
    const paused = await h.service.startSession('user-1', { agentId: 'agent-team', initialInput: '简历' });

    // Evaluator fails JSON twice (initial + 1 repair retry) -> should NOT crash, should apply fallbackPatch { lastScore: 70 }
    h.gateway.chat
      .mockResolvedValueOnce({ content: 'not valid json at all', usage: { promptTokens: 40, completionTokens: 10 }, provider: 'deepseek', model: 'deepseek-chat' })
      .mockResolvedValueOnce({ content: 'still broken', usage: { promptTokens: 40, completionTokens: 10 }, provider: 'deepseek', model: 'deepseek-chat' });
    h.gateway.streamChat.mockImplementationOnce(async function* () {
      yield { content: '继续下一题', usage: { promptTokens: 50, completionTokens: 10 }, provider: 'deepseek', model: 'deepseek-chat' };
    });

    const next = await h.service.submitTurn('user-1', paused.id, '我的回答');
    expect(next.status).toBe('WAITING_INPUT');
    expect(next.state).toMatchObject({ lastScore: 70, weakness: 'guardrail-default', difficulty: 3 });
    const evalEntry = (next.history as any[]).find((item) => item.roleId === 'evaluator');
    expect(evalEntry?.guardrailFallback).toBe(true);
  });

  it('enforces maxTurns cycle bound and terminates cleanly with COMPLETED', async () => {
    const h = createInMemoryHarness();
    h.gateway.chat.mockResolvedValue({
      content: '{"candidateLevel":"senior","topicPool":"sys","lastScore":75,"weakness":"none"}',
      usage: { promptTokens: 30, completionTokens: 15 },
      provider: 'deepseek',
      model: 'deepseek-chat',
    });
    h.gateway.streamChat.mockImplementation(async function* () {
      yield { content: '下一题', usage: { promptTokens: 30, completionTokens: 10 }, provider: 'deepseek', model: 'deepseek-chat' };
    });

    let sess = await h.service.startSession('user-1', { agentId: 'agent-team', initialInput: '简历' });
    sess = await h.service.submitTurn('user-1', sess.id, '回答1'); // turnCount = 1
    sess = await h.service.submitTurn('user-1', sess.id, '回答2'); // turnCount = 2
    sess = await h.service.submitTurn('user-1', sess.id, '回答3'); // turnCount = 3 === maxTurns -> COMPLETED
    expect(sess.status).toBe('COMPLETED');
    expect(sess.state).toMatchObject({ terminatedReason: 'MAX_TURNS_REACHED' });
  });

  it('wires CreditsService reserve -> settle on normal turn and reserve -> refund on failure', async () => {
    const h = createInMemoryHarness();
    h.gateway.chat.mockResolvedValueOnce({
      content: '{"candidateLevel":"senior","topicPool":"sys"}',
      usage: { promptTokens: 50, completionTokens: 20 },
      provider: 'deepseek',
      model: 'deepseek-chat',
    });
    h.gateway.streamChat.mockImplementationOnce(async function* () {
      yield { content: '第一题', usage: { promptTokens: 50, completionTokens: 10 }, provider: 'deepseek', model: 'deepseek-chat' };
    });

    await h.service.startSession('user-1', { agentId: 'agent-team', initialInput: '简历' });
    expect(h.credits.reserveCredits).toHaveBeenCalledTimes(1);
    expect(h.credits.settleCredits).toHaveBeenCalledTimes(1);
    expect(h.credits.refundCredits).toHaveBeenCalledTimes(0);

    // Next session fails in streaming interviewer -> must refund reserved credits
    h.gateway.chat.mockResolvedValueOnce({
      content: '{"candidateLevel":"senior","topicPool":"sys"}',
      usage: { promptTokens: 50, completionTokens: 20 },
      provider: 'deepseek',
      model: 'deepseek-chat',
    });
    h.gateway.streamChat.mockImplementationOnce(async function* () {
      throw new Error('upstream 503');
    });
    await expect(
      h.service.startSession('user-1', { agentId: 'agent-team', initialInput: '简历2' }),
    ).rejects.toThrow(/upstream 503/);
    expect(h.credits.reserveCredits).toHaveBeenCalledTimes(2);
    expect(h.credits.refundCredits).toHaveBeenCalledTimes(1);
  });

  it('records TEAM_SESSION_START and TEAM_SESSION_TURN SUCCEEDED and REJECTED operation logs', async () => {
    const h = createInMemoryHarness();
    h.gateway.chat.mockResolvedValueOnce({
      content: '{"candidateLevel":"senior","topicPool":"sys"}',
      usage: { promptTokens: 50, completionTokens: 20 },
      provider: 'deepseek',
      model: 'deepseek-chat',
    });
    h.gateway.streamChat.mockImplementationOnce(async function* () {
      yield { content: '第一题', usage: { promptTokens: 50, completionTokens: 10 }, provider: 'deepseek', model: 'deepseek-chat' };
    });

    const paused = await h.service.startSession('user-1', { agentId: 'agent-team', initialInput: '简历' });
    expect(h.prisma.labOperationLog.create).toHaveBeenLastCalledWith({
      data: {
        actorId: 'user-1',
        action: 'TEAM_SESSION_START',
        objectType: 'TEAM_SESSION',
        objectId: paused.id,
        outcome: 'SUCCEEDED',
      },
    });

    h.gateway.chat.mockResolvedValueOnce({
      content: '{"lastScore":80,"weakness":"none"}',
      usage: { promptTokens: 50, completionTokens: 20 },
      provider: 'deepseek',
      model: 'deepseek-chat',
    });
    h.gateway.streamChat.mockImplementationOnce(async function* () {
      yield { content: '第二题', usage: { promptTokens: 50, completionTokens: 10 }, provider: 'deepseek', model: 'deepseek-chat' };
    });

    await h.service.submitTurn('user-1', paused.id, '我的回答');
    expect(h.prisma.labOperationLog.create).toHaveBeenLastCalledWith({
      data: {
        actorId: 'user-1',
        action: 'TEAM_SESSION_TURN',
        objectType: 'TEAM_SESSION',
        objectId: paused.id,
        outcome: 'SUCCEEDED',
      },
    });

    // Rejected startSession (stream failure after session created)
    h.gateway.chat.mockResolvedValueOnce({
      content: '{"candidateLevel":"senior","topicPool":"sys"}',
      usage: { promptTokens: 50, completionTokens: 20 },
      provider: 'deepseek',
      model: 'deepseek-chat',
    });
    h.gateway.streamChat.mockImplementationOnce(async function* () {
      throw new Error('upstream 503');
    });
    await expect(
      h.service.startSession('user-1', { agentId: 'agent-team', initialInput: '简历2' }),
    ).rejects.toThrow(/upstream 503/);
    expect(h.prisma.labOperationLog.create).toHaveBeenLastCalledWith({
      data: {
        actorId: 'user-1',
        action: 'TEAM_SESSION_START',
        objectType: 'TEAM_SESSION',
        objectId: 'sess-2',
        outcome: 'REJECTED',
      },
    });

    // Rejected submitTurn (missing session)
    await expect(
      h.service.submitTurn('user-1', 'sess-missing', '我的回答'),
    ).rejects.toThrow(/不存在或无权访问/);
    expect(h.prisma.labOperationLog.create).toHaveBeenLastCalledWith({
      data: {
        actorId: 'user-1',
        action: 'TEAM_SESSION_TURN',
        objectType: 'TEAM_SESSION',
        objectId: 'sess-missing',
        outcome: 'REJECTED',
      },
    });
  });
});
