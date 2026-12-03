import { boundKnowledgeApproval, configuredToolCallBudget, KNOWLEDGE_READ_TOOL } from './knowledge-read.tool';

const expected = {
  workspaceId: 'workspace',
  versionId: 'version',
  userId: 'user',
  query: 'Article',
  controlRunId: 'run',
  leaseOwner: null as string | null,
};

function call(args: Record<string, unknown> = {}) {
  return {
    runId: 'run',
    workspaceId: 'workspace',
    toolName: KNOWLEDGE_READ_TOOL,
    callId: 'call',
    args: {
      versionId: 'version',
      userId: 'user',
      query: 'Article',
      controlRunId: 'run',
      leaseOwner: null,
      ...args,
    },
  };
}

describe('knowledge.read approval and budget', () => {
  it('approves only the exact bound read', async () => {
    const handler = boundKnowledgeApproval(expected);
    await expect(handler.decide(call())).resolves.toBe('APPROVED');
  });

  it('denies a different version, an extra field, or another tool', async () => {
    const handler = boundKnowledgeApproval(expected);
    await expect(handler.decide(call({ versionId: 'other' }))).resolves.toBe('DENIED');
    await expect(handler.decide(call({ collectionIds: ['forged'] }))).resolves.toBe('DENIED');
    await expect(handler.decide({ ...call(), toolName: 'knowledge_bank' })).resolves.toBe('DENIED');
  });

  it('budgets one read for a bound single Agent and none for a workflow parent or unbound version', () => {
    const runtime = { adapter: 'single-agent-v1', maxEstimatedCostCny: 0.05, maxDurationMs: 1000 };
    expect(configuredToolCallBudget({ runtimeConfig: runtime, knowledgeBindings: { collectionIds: ['one'] } })).toBe(1);
    expect(configuredToolCallBudget({ runtimeConfig: runtime, knowledgeBindings: {} })).toBe(0);
    expect(configuredToolCallBudget({ runtimeConfig: { ...runtime, adapter: 'finite-workflow-v1' }, knowledgeBindings: { collectionIds: ['one'] } })).toBe(0);
    expect(configuredToolCallBudget({ runtimeConfig: runtime, memoryBindings: { longTerm: ['milvus'] } })).toBe(0);
  });
});
