import { ApplicationAdapterRegistry, InterviewTurnAdapter, LEGACY_INTERVIEW_ADAPTER_ID, requestedApplicationAdapterId } from './application-adapter';

const snapshot = { id: 'version-1', version: '1.0.0', status: 'PUBLISHED' as const, systemPrompt: 'Approved policy' };
const facts = {
  applicationId: 'application-1',
  agentId: 'agent-1',
  interview: { id: 'interview-1', position: '后端工程师', level: 'P6' },
  message: '请开始',
  publishedSnapshot: snapshot,
};

describe('Interview application adapter', () => {
  const adapter = new InterviewTurnAdapter();

  it('maps one published turn onto a fixed version command and leaves identity to the caller', () => {
    const command = adapter.planTurn(facts);
    expect(command).toEqual({
      type: 'start',
      agentId: 'agent-1',
      request: {
        agentVersionId: 'version-1',
        application: 'interview',
        externalRunId: 'interview-1',
        input: { message: '请开始', position: '后端工程师', level: 'P6', sessionId: 'interview-1' },
      },
      approvedPolicy: 'Approved policy',
      agentVersion: { id: 'version-1', version: '1.0.0' },
      association: { applicationId: 'application-1', externalSessionId: 'interview-1' },
    });
    expect(command).not.toHaveProperty('userId');
    expect(command).not.toHaveProperty('status');
    expect(command).not.toHaveProperty('role');
  });

  it.each([null, { ...snapshot, status: 'DRAFT' as const }])('rejects an unpublished snapshot %j', snapshotValue => {
    expect(adapter.planTurn({ ...facts, publishedSnapshot: snapshotValue as any }).type).toBe('reject');
  });

  it('returns only the response string for a completed turn', () => {
    expect(adapter.planCompletion('run-1', 'Synthetic answer')).toEqual({ type: 'record-output', runId: 'run-1', response: 'Synthetic answer' });
    expect(adapter.planCompletion('run-1', { response: 'Synthetic answer', role: 'ADMIN' }).type).toBe('reject');
    expect(adapter.planCompletion('', 'Synthetic answer').type).toBe('reject');
  });

  it('treats the legacy bridge id and the interview turn id as the same adapter, and rejects any other id', () => {
    const registry = new ApplicationAdapterRegistry();
    expect(registry.resolve(LEGACY_INTERVIEW_ADAPTER_ID)).toBe(registry.resolve('interview-turn'));
    expect(requestedApplicationAdapterId(undefined)).toBe(LEGACY_INTERVIEW_ADAPTER_ID);
    expect(requestedApplicationAdapterId({ adapter: 'interview-turn' })).toBe('interview-turn');
    expect(() => registry.resolve('untrusted-plugin')).toThrow('未知应用适配器');
    expect(() => registry.resolve(undefined)).toThrow('未知应用适配器');
  });
});
