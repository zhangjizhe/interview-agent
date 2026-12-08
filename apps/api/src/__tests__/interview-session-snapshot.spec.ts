jest.mock('../modules/agent/interview-agent.service', () => ({ InterviewAgentService: class {} }));
jest.mock('../modules/agent/multi-agent.service', () => ({ MultiAgentService: class {} }));
jest.mock('../modules/memory/memory.service', () => ({ MemoryService: class {} }));
jest.mock('../modules/interview/services/resume-rag.service', () => ({ ResumeRAGService: class {} }));
jest.mock('../modules/interview/services/evaluation.service', () => ({ EvaluationService: class {} }));
jest.mock('../modules/interview/services/training.service', () => ({ TrainingService: class {} }));
jest.mock('../modules/interview/services/question-generator.service', () => ({ QuestionGeneratorService: class {} }));
jest.mock('../modules/interview/services/resume-parser.service', () => ({ ResumeParserService: class {} }));
jest.mock('../modules/interview/services/scoring.service', () => ({ ScoringService: class {} }));
jest.mock('../modules/interview/services/question-confirmation.service', () => ({ QuestionConfirmationService: class {} }));

import { NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { InterviewLifecycleController } from '../modules/interview/controllers/interview-lifecycle.controller';
import { InterviewFlowController } from '../modules/interview/controllers/interview-flow.controller';
import { InterviewLabBridgeService } from '../modules/agent-lab/interview-lab-bridge.service';
import { AgentRuntimeService } from '../modules/agent-lab/agent-runtime.service';
import { RuntimeAdapterRegistry } from '../modules/agent-lab/runtime-adapter.registry';
import { InterviewAgentService } from '../modules/agent/interview-agent.service';
import { MultiAgentService } from '../modules/agent/multi-agent.service';
import { MemoryService } from '../modules/memory/memory.service';
import { ResumeRAGService } from '../modules/interview/services/resume-rag.service';
import { EvaluationService } from '../modules/interview/services/evaluation.service';
import { TrainingService } from '../modules/interview/services/training.service';
import { UsageService } from '../modules/llm/usage/usage.service';
import { QuestionConfirmationService } from '../modules/interview/services/question-confirmation.service';
import { QuestionPresentationService } from '../modules/interview/services/question-presentation.service';
import { StreamMessageDeliveryService } from '../modules/interview/services/stream-message-delivery.service';
import { QuestionGeneratorService } from '../modules/interview/services/question-generator.service';
import { ResumeParserService } from '../modules/interview/services/resume-parser.service';
import { ScoringService } from '../modules/interview/services/scoring.service';
import { ApplicationService } from '../modules/agent-lab/application.service';
import { TraceEventService } from '../modules/agent-lab/trace-event.service';
import { TraceBundleService } from '../modules/agent-lab/trace-bundle.service';
import { PrismaService } from '../infra/prisma/prisma.service';
import { tenantContext } from '../modules/organizations/tenant-context';
import { scopeQuery } from '../modules/organizations/tenant-policy';

type Row = Record<string, any>;

function createScopedStore() {
  const tables = {
    workspace: [] as Row[],
    agent: [] as Row[],
    agentVersion: [] as Row[],
    application: [] as Row[],
    interview: [] as Row[],
    interviewSessionSnapshot: [] as Row[],
    run: [] as Row[],
    applicationRun: [] as Row[],
    traceEvent: [] as Row[],
  };
  let seq = 0;
  const nextId = (prefix: string) => `${prefix}-${++seq}`;

  const matchWhere = (row: Row, where: Row = {}) => Object.entries(where).every(([key, value]) => {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      if ('in' in value) return (value as any).in.includes(row[key]);
      return true;
    }
    return row[key] === value;
  });

  const attachRelations = (model: string, row: Row | null, include?: Row, select?: Row): any => {
    if (!row) return null;
    const base = { ...row };
    if (model === 'interview' && (include?.sessionSnapshot || select?.sessionSnapshot)) {
      const snap = tables.interviewSessionSnapshot.find(s => s.interviewId === row.id && s.organizationId === row.organizationId) ?? null;
      const snapSelect = include?.sessionSnapshot?.select ?? select?.sessionSnapshot?.select;
      base.sessionSnapshot = snap && snapSelect
        ? Object.fromEntries(Object.keys(snapSelect).filter(k => snapSelect[k]).map(k => [k, snap[k]]))
        : snap;
    }
    if (model === 'interview' && include?.messages) base.messages = [];
    if (model === 'interview' && include?.report) base.report = null;
    if (model === 'agent' && include?.currentVersion) {
      base.currentVersion = tables.agentVersion.find(v => v.id === row.currentVersionId && v.organizationId === row.organizationId) ?? null;
    }
    if (model === 'applicationRun' && (include?.run || select?.run)) {
      const runRow = tables.run.find(r => r.id === row.runId && r.organizationId === row.organizationId) ?? null;
      const runSelect = include?.run?.select ?? select?.run?.select;
      base.run = runRow && runSelect
        ? Object.fromEntries(Object.keys(runSelect).filter(k => runSelect[k]).map(k => [k, runRow[k]]))
        : runRow;
    }
    return base;
  };

  const modelProxy = (modelName: string, table: Row[]) => ({
    findFirst: jest.fn(async (args: any = {}) => {
      const scoped = scopeQuery(modelName, 'findFirst', args);
      let matches = table.filter(row => matchWhere(row, scoped.where));
      if (scoped.orderBy?.createdAt) {
        const dir = scoped.orderBy.createdAt === 'desc' ? -1 : 1;
        matches = [...matches].sort((a, b) => (new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()) * dir);
      }
      const found = matches[0] ?? null;
      return attachRelations(modelName.charAt(0).toLowerCase() + modelName.slice(1), found, scoped.include, scoped.select);
    }),
    findUnique: jest.fn(async (args: any = {}) => {
      const scoped = scopeQuery(modelName, 'findUnique', args);
      const found = table.find(row => matchWhere(row, scoped.where)) ?? null;
      return attachRelations(modelName.charAt(0).toLowerCase() + modelName.slice(1), found, scoped.include, scoped.select);
    }),
    findMany: jest.fn(async (args: any = {}) => {
      const scoped = scopeQuery(modelName, 'findMany', args);
      return table
        .filter(row => matchWhere(row, scoped.where))
        .map(row => attachRelations(modelName.charAt(0).toLowerCase() + modelName.slice(1), row, scoped.include, scoped.select));
    }),
    create: jest.fn(async (args: any) => {
      const scoped = scopeQuery(modelName, 'create', args);
      if (modelName === 'InterviewSessionSnapshot' && table.some(r => r.interviewId === scoped.data.interviewId)) {
        const err: any = new Error('Unique constraint failed');
        err.code = 'P2002';
        throw err;
      }
      const row = { id: nextId(modelName.toLowerCase()), createdAt: new Date(), startedAt: new Date(), ...scoped.data };
      table.push(row);
      return { ...row };
    }),
    update: jest.fn(async (args: any) => {
      const scoped = scopeQuery(modelName, 'update', args);
      const idx = table.findIndex(row => matchWhere(row, scoped.where));
      if (idx < 0) throw new NotFoundException('Resource not found');
      table[idx] = { ...table[idx], ...scoped.data };
      return { ...table[idx] };
    }),
    upsert: jest.fn(async (args: any) => {
      const scoped = scopeQuery(modelName, 'upsert', args);
      const existing = table.find(row => matchWhere(row, scoped.where));
      if (existing) return { ...existing };
      const row = { id: nextId(modelName.toLowerCase()), createdAt: new Date(), ...scoped.create };
      table.push(row);
      return { ...row };
    }),
  });

  const prisma: any = {
    tables,
    workspace: modelProxy('Workspace', tables.workspace),
    agent: modelProxy('Agent', tables.agent),
    agentVersion: modelProxy('AgentVersion', tables.agentVersion),
    application: modelProxy('Application', tables.application),
    interview: modelProxy('Interview', tables.interview),
    interviewSessionSnapshot: modelProxy('InterviewSessionSnapshot', tables.interviewSessionSnapshot),
    run: modelProxy('Run', tables.run),
    applicationRun: modelProxy('ApplicationRun', tables.applicationRun),
    traceEvent: modelProxy('TraceEvent', tables.traceEvent),
  };
  return prisma;
}

describe('Interview session-level version snapshot (real entrypoints)', () => {
  let app: any;
  let base: string;
  let prisma: ReturnType<typeof createScopedStore>;
  const agent = { processMessage: jest.fn() };
  const delivery = {
    claimCandidateMessage: jest.fn(),
    persistAssistantResponse: jest.fn().mockResolvedValue(undefined),
    releaseUnansweredMessage: jest.fn().mockResolvedValue(undefined),
  };
  const presentation = {
    readCurrent: jest.fn(),
    claimAnswer: jest.fn(),
    finishAnswer: jest.fn().mockResolvedValue(undefined),
    presentCurrent: jest.fn().mockResolvedValue(null),
    markUnknown: jest.fn().mockResolvedValue(undefined),
    releaseBeforeDispatch: jest.fn().mockResolvedValue(undefined),
  };
  const resumeRag = { searchByUser: jest.fn() };

  function seedTenantVersion(orgId: string, userId: string, version: { id: string; version: string; systemPrompt: string }) {
    let ws = prisma.tables.workspace.find(w => w.organizationId === orgId && w.ownerId === userId);
    if (!ws) {
      ws = { id: `ws-${orgId}-${userId}`, organizationId: orgId, ownerId: userId, slug: `personal-${userId}` };
      prisma.tables.workspace.push(ws);
    }
    let ag = prisma.tables.agent.find(a => a.organizationId === orgId && a.workspaceId === ws.id);
    if (!ag) {
      ag = { id: `agent-${orgId}-${userId}`, organizationId: orgId, workspaceId: ws.id, key: 'interview-default', status: 'ACTIVE', currentVersionId: version.id };
      prisma.tables.agent.push(ag);
    }
    const ver = {
      id: version.id,
      organizationId: orgId,
      agentId: ag.id,
      version: version.version,
      status: 'PUBLISHED',
      systemPrompt: version.systemPrompt,
      runtimeConfig: { adapter: 'interview-multi-agent' },
      modelConfig: { model: 'qwen-plus' },
      toolBindings: null,
      knowledgeBindings: null,
      memoryBindings: null,
    };
    prisma.tables.agentVersion.push(ver);
    ag.currentVersionId = ver.id;
    let appRow = prisma.tables.application.find(a => a.organizationId === orgId && a.workspaceId === ws.id && a.key === 'interview');
    if (!appRow) {
      appRow = { id: `app-${orgId}-${userId}`, organizationId: orgId, workspaceId: ws.id, agentId: ag.id, key: 'interview', config: { adapter: 'legacy-sse-bridge' } };
      prisma.tables.application.push(appRow);
    }
    return { ws, ag, ver, appRow };
  }

  beforeAll(async () => {
    prisma = createScopedStore();
    const applications = {
      bootstrapInterviewApplication: jest.fn(async (userId: string) => {
        const orgId = tenantContext.getStore()!.organizationId;
        const appRow = prisma.tables.application.find(a => a.organizationId === orgId && a.workspaceId === `ws-${orgId}-${userId}`);
        const ag = prisma.tables.agent.find(a => a.id === appRow.agentId && a.organizationId === orgId);
        const currentVersion = prisma.tables.agentVersion.find(v => v.id === ag.currentVersionId && v.organizationId === orgId);
        return { ...appRow, agent: { ...ag, currentVersion } };
      }),
    };
    const trace = {
      append: jest.fn(async (runId: string, event: any) => {
        const orgId = tenantContext.getStore()?.organizationId ?? 'default-organization';
        prisma.tables.traceEvent.push({ id: `trace-${prisma.tables.traceEvent.length + 1}`, organizationId: orgId, runId, ...event });
      }),
    };
    const usage = {
      assertInterviewAllowed: jest.fn().mockResolvedValue(undefined),
      createInterview: jest.fn((data: any) => prisma.interview.create({ data })),
      cancelFailedInterview: jest.fn().mockResolvedValue(undefined),
    };

    const module = await Test.createTestingModule({
      controllers: [InterviewLifecycleController, InterviewFlowController],
      providers: [
        { provide: PrismaService, useValue: prisma },
        { provide: ApplicationService, useValue: applications },
        { provide: TraceEventService, useValue: trace },
        { provide: TraceBundleService, useValue: {} },
        { provide: 'CONFIGURED_RUNTIME', useValue: {} },
        { provide: RuntimeAdapterRegistry, useValue: new RuntimeAdapterRegistry([]) },
        AgentRuntimeService,
        InterviewLabBridgeService,
        { provide: InterviewAgentService, useValue: agent },
        { provide: MultiAgentService, useValue: { isEnabled: () => false } },
        { provide: MemoryService, useValue: {} },
        { provide: ResumeRAGService, useValue: resumeRag },
        { provide: EvaluationService, useValue: {} },
        { provide: TrainingService, useValue: {} },
        { provide: UsageService, useValue: usage },
        { provide: QuestionConfirmationService, useValue: {} },
        { provide: QuestionPresentationService, useValue: presentation },
        { provide: StreamMessageDeliveryService, useValue: delivery },
        { provide: QuestionGeneratorService, useValue: {} },
        { provide: ResumeParserService, useValue: {} },
        { provide: ScoringService, useValue: {} },
      ],
    }).compile();

    app = module.createNestApplication();
    app.use((req: any, _res: any, next: any) => {
      const userId = String(req.headers['x-test-user'] || 'user-a');
      const organizationId = String(req.headers['x-test-org'] || 'org-a');
      req.user = { userId, organizationId };
      tenantContext.run({ organizationId, userId }, next);
    });
    await app.listen(0, '127.0.0.1');
    base = await app.getUrl();
  });

  beforeEach(() => {
    prisma.tables.workspace.length = 0;
    prisma.tables.agent.length = 0;
    prisma.tables.agentVersion.length = 0;
    prisma.tables.application.length = 0;
    prisma.tables.interview.length = 0;
    prisma.tables.interviewSessionSnapshot.length = 0;
    prisma.tables.run.length = 0;
    prisma.tables.applicationRun.length = 0;
    prisma.tables.traceEvent.length = 0;
    jest.clearAllMocks();

    resumeRag.searchByUser.mockResolvedValue([{ name: 'resume.md' }]);
    presentation.readCurrent.mockResolvedValue({ presentationId: 'pres-1', state: 'OPEN', question: 'Q1' });
    presentation.claimAnswer.mockResolvedValue({ state: 'CLAIMED', taskId: 'task-1', claimToken: 'token-1' });
    let msgSeq = 0;
    delivery.claimCandidateMessage.mockImplementation(async () => ({ state: 'new', message: { id: `msg-${++msgSeq}` } }));
    agent.processMessage.mockImplementation(async function* () {
      yield { type: 'token', content: 'Answer accepted.' };
    });
  });

  afterAll(async () => {
    await app?.close();
  });

  async function api(path: string, options: { method?: string; body?: unknown; user?: string; org?: string } = {}) {
    const res = await fetch(`${base}${path}`, {
      method: options.method ?? 'GET',
      headers: {
        'Content-Type': 'application/json',
        'x-test-user': options.user ?? 'user-a',
        'x-test-org': options.org ?? 'org-a',
      },
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: AbortSignal.timeout(5000),
    });
    const text = await res.text();
    return { status: res.status, text, json: () => JSON.parse(text) };
  }

  it('pins existing sessions to v1 across new v2 publications, keeps v1 in subsequent turns and history, and isolates tenants', async () => {
    seedTenantVersion('org-a', 'user-a', { id: 'ver-a-1', version: '1.0.0', systemPrompt: 'Policy v1' });
    seedTenantVersion('org-b', 'user-b', { id: 'ver-b-1', version: '1.0.0', systemPrompt: 'Tenant B Policy' });

    // 1. Start Session 1 under v1
    const start1 = await api('/interview/start', {
      method: 'POST',
      body: { position: 'Backend', level: 'P6' },
      user: 'user-a',
      org: 'org-a',
    });
    expect(start1.status).toBe(201);
    const session1Id = start1.json().interviewId;
    expect(start1.json().interview.sessionSnapshot).toMatchObject({
      agentVersionId: 'ver-a-1',
      version: '1.0.0',
    });
    expect(start1.json().interview.sessionSnapshot.systemPrompt).toBeUndefined();

    // Turn 1 on Session 1 uses v1
    const turn1 = await api(`/interview/${session1Id}/message`, {
      method: 'POST',
      body: { content: 'My first answer', clientMessageId: 'client-msg-turn-1', operation: 'ANSWER', presentationId: 'pres-1' },
      user: 'user-a',
      org: 'org-a',
    });
    expect(turn1.text).toContain('data: [DONE]');
    expect(agent.processMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({ sessionId: session1Id, approvedAgentPolicy: 'Policy v1' }),
      'My first answer',
    );

    // 2. Publish v2 for org-a
    seedTenantVersion('org-a', 'user-a', { id: 'ver-a-2', version: '2.0.0', systemPrompt: 'Policy v2' });

    // Start Session 2 under v2 -> new session gets v2
    const start2 = await api('/interview/start', {
      method: 'POST',
      body: { position: 'Backend', level: 'P6' },
      user: 'user-a',
      org: 'org-a',
    });
    expect(start2.status).toBe(201);
    const session2Id = start2.json().interviewId;
    expect(start2.json().interview.sessionSnapshot).toMatchObject({
      agentVersionId: 'ver-a-2',
      version: '2.0.0',
    });

    // 3. Subsequent Turn 2 on Session 1 STILL uses v1 (not v2!)
    const turn2 = await api(`/interview/${session1Id}/message`, {
      method: 'POST',
      body: { content: 'My second answer', clientMessageId: 'client-msg-turn-2', operation: 'ANSWER', presentationId: 'pres-1' },
      user: 'user-a',
      org: 'org-a',
    });
    expect(turn2.text).toContain('data: [DONE]');
    expect(agent.processMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({ sessionId: session1Id, approvedAgentPolicy: 'Policy v1' }),
      'My second answer',
    );

    // Verify Runs & Trace runtimeEnvelope reflect session-scoped v1 for both turns of Session 1
    const session1Runs = prisma.tables.run.filter(r => r.externalRunId === session1Id);
    expect(session1Runs).toHaveLength(2);
    expect(session1Runs.map(r => r.agentVersionId)).toEqual(['ver-a-1', 'ver-a-1']);
    const turn2StartTrace = prisma.tables.traceEvent.find(t => t.runId === session1Runs[1].id && t.type === 'turn.start');
    expect(turn2StartTrace?.payload?.runtimeEnvelope?.agentVersionSnapshot).toMatchObject({
      id: 'ver-a-1',
      version: '1.0.0',
      scope: 'session',
      persistedSession: true,
    });

    // 4. History records are not overwritten by v2
    const detail1 = await api(`/interview/${session1Id}`, { user: 'user-a', org: 'org-a' });
    expect(detail1.status).toBe(200);
    expect(detail1.json().sessionSnapshot).toMatchObject({ agentVersionId: 'ver-a-1', version: '1.0.0' });
    expect(detail1.json().sessionSnapshot.systemPrompt).toBeUndefined();

    const listA = await api('/interview/list', { user: 'user-a', org: 'org-a' });
    expect(listA.status).toBe(200);
    const listed1 = listA.json().find((i: any) => i.id === session1Id);
    const listed2 = listA.json().find((i: any) => i.id === session2Id);
    expect(listed1.sessionSnapshot).toMatchObject({ agentVersionId: 'ver-a-1', version: '1.0.0' });
    expect(listed2.sessionSnapshot).toMatchObject({ agentVersionId: 'ver-a-2', version: '2.0.0' });

    // 5. Cross-tenant isolation: org-b / user-b cannot read or mutate org-a's session or snapshot
    const crossRead = await api(`/interview/${session1Id}`, { user: 'user-b', org: 'org-b' });
    expect(crossRead.status).toBe(404);
    const crossTurn = await api(`/interview/${session1Id}/message`, {
      method: 'POST',
      body: { content: 'Cross tenant attack', clientMessageId: 'client-msg-cross-1', operation: 'ANSWER', presentationId: 'pres-1' },
      user: 'user-b',
      org: 'org-b',
    });
    expect(crossTurn.status).toBe(404);
    expect(prisma.tables.interviewSessionSnapshot.find(s => s.interviewId === session1Id)?.agentVersionId).toBe('ver-a-1');
  });

  it('backfills a legacy interview without a snapshot from its earliest ApplicationRun version on first post-migration turn', async () => {
    const { appRow } = seedTenantVersion('org-a', 'user-a', { id: 'ver-a-1', version: '1.0.0', systemPrompt: 'Policy v1' });
    // Publish v2 so currentVersion is now v2
    seedTenantVersion('org-a', 'user-a', { id: 'ver-a-2', version: '2.0.0', systemPrompt: 'Policy v2' });

    const legacyId = 'interview-legacy-1';
    prisma.tables.interview.push({
      id: legacyId,
      organizationId: 'org-a',
      userId: 'user-a',
      position: 'Backend',
      level: 'P6',
      status: 'IN_PROGRESS',
      startedAt: new Date('2026-12-01T00:00:00.000Z'),
    });
    prisma.tables.run.push({
      id: 'run-legacy-1',
      organizationId: 'org-a',
      agentId: appRow.agentId,
      agentVersionId: 'ver-a-1',
      externalRunId: legacyId,
      status: 'COMPLETED',
    });
    prisma.tables.applicationRun.push({
      id: 'app-run-legacy-1',
      organizationId: 'org-a',
      applicationId: appRow.id,
      runId: 'run-legacy-1',
      externalSessionId: legacyId,
      createdAt: new Date('2026-12-01T00:00:01.000Z'),
    });

    const turn = await api(`/interview/${legacyId}/message`, {
      method: 'POST',
      body: { content: 'Post-migration turn', clientMessageId: 'client-msg-legacy-1', operation: 'ANSWER', presentationId: 'pres-1' },
      user: 'user-a',
      org: 'org-a',
    });
    expect(turn.text).toContain('data: [DONE]');
    expect(agent.processMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({ sessionId: legacyId, approvedAgentPolicy: 'Policy v1' }),
      'Post-migration turn',
    );

    const detail = await api(`/interview/${legacyId}`, { user: 'user-a', org: 'org-a' });
    expect(detail.status).toBe(200);
    expect(detail.json().sessionSnapshot).toMatchObject({
      agentVersionId: 'ver-a-1',
      version: '1.0.0',
    });
  });
});
