import { createRuntimeEnvelope, resolveRuntimePurpose } from './runtime-envelope';
import { classifyRuntimeFailure, usageEvidenceStatus, RuntimeDeadlineExceededError, RuntimeProviderResultUnknownError } from './runtime-event';
import { RuntimeCancelledError } from './configured-runtime.contract';
import { RuntimeOutputContractError } from './runtime-result.contract';

const source = {
  organizationId: 'org-server',
  workspaceId: 'workspace-server',
  userId: 'user-server',
  applicationKey: 'interview',
  applicationId: null,
  sessionId: 'session-server',
  runId: 'run-server',
  parentRunId: null as string | null,
  requestKey: 'server-key',
  purpose: 'PRODUCTION' as const,
  version: { id: 'version-server', version: '1.0.0', status: 'PUBLISHED', systemPrompt: 'Approved', runtimeConfig: { adapter: 'interview-multi-agent' } },
  input: { message: 'Synthetic', userId: 'intruder', organizationId: 'org-client', purpose: 'RECORDED_IMPORT', requestKey: 'client-key' },
  capabilities: ['message'],
  declaredCapabilities: ['message'],
  startedAt: null,
};

describe('runtime envelope contract', () => {
  it('keeps identity, purpose and request key on the server side of the envelope', () => {
    const envelope = createRuntimeEnvelope(source);
    expect(envelope).toMatchObject({
      schemaVersion: 1, organizationId: 'org-server', userId: 'user-server', workspaceId: 'workspace-server',
      purpose: 'PRODUCTION', requestKey: 'server-key', turnId: null, sessionId: 'session-server',
      capabilities: ['message'], declaredCapabilities: ['message'],
    });
    expect(envelope.input).toMatchObject({ userId: 'intruder', requestKey: 'client-key' });
    expect(envelope.input).not.toBe(source.input);
    expect(envelope.agentVersionSnapshot).toMatchObject({ scope: 'turn', persistedSession: false, fingerprints: { rubric: null } });
    expect(envelope.agentVersionSnapshot.fingerprints.prompt).toMatch(/^[a-f0-9]{64}$/);
    const sessionEnvelope = createRuntimeEnvelope({ ...source, persistedSession: true });
    expect(sessionEnvelope.agentVersionSnapshot).toMatchObject({ scope: 'session', persistedSession: true });
    expect(envelope.budget).toEqual({ maxEstimatedCostCny: null, maxDurationMs: null, source: 'unknown' });
    expect(envelope.deadline).toBeNull();
    expect(() => { (envelope as { userId: string }).userId = 'intruder'; }).toThrow();
  });

  it('reads only finite configured budget fields and can set a deadline from them', () => {
    const startedAt = new Date('2026-12-02T00:00:00.000Z');
    const envelope = createRuntimeEnvelope({
      ...source,
      startedAt,
      version: { ...source.version, runtimeConfig: { maxEstimatedCostCny: 0.5, maxDurationMs: 1000, ignored: -1 } },
    });
    expect(envelope.budget).toEqual({ maxEstimatedCostCny: 0.5, maxDurationMs: 1000, source: 'runtime-config' });
    expect(envelope.deadline).toBe('2026-12-02T00:00:01.000Z');
    const unknown = createRuntimeEnvelope({ ...source, version: { ...source.version, runtimeConfig: { maxEstimatedCostCny: Number.NaN, maxDurationMs: 0 } } });
    expect(unknown.budget).toEqual({ maxEstimatedCostCny: null, maxDurationMs: null, source: 'unknown' });
  });

  it.each([
    [{ explicit: 'EVALUATION', allowDraftVersion: true }, 'EVALUATION'],
    [{ explicit: 'RECORDED_IMPORT', allowDraftVersion: true }, 'RECORDED_IMPORT'],
    [{ allowDraftVersion: true }, 'DRAFT_TEST'],
    [{ explicit: 'client-purpose' }, 'PRODUCTION'],
    [{}, 'PRODUCTION'],
  ])('resolves purpose %j to %s', (options, purpose) => {
    expect(resolveRuntimePurpose(options)).toBe(purpose);
  });
});

describe('runtime structured events', () => {
  it.each([
    [new RuntimeCancelledError('stop'), 'run.cancelled', 'cancelled', 'CANCELLED'],
    [new RuntimeDeadlineExceededError('deadline'), 'run.deadline_exceeded', 'deadline', 'FAILED'],
    [new RuntimeProviderResultUnknownError('unknown'), 'provider.result_unknown', 'provider_unknown', 'FAILED'],
    [new RuntimeOutputContractError(), 'run.failed', 'contract', 'FAILED'],
    [new Error('boom'), 'run.failed', 'execution', 'FAILED'],
  ])('classifies %p', (error, kind, errorClass, status) => {
    expect(classifyRuntimeFailure(error)).toMatchObject({ kind, errorClass, status });
  });

  it('does not describe missing usage as zero', () => {
    expect(usageEvidenceStatus(undefined)).toBe('unknown');
    expect(usageEvidenceStatus({ estimatedCostCny: 0.01 })).toBe('partial');
    expect(usageEvidenceStatus({ estimatedCostCny: 0.01, tokenUsage: { promptTokens: 1, completionTokens: 1, totalTokens: 2, calls: 1 } })).toBe('reported');
  });
});
