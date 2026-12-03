import { validateConfiguredVersion } from './configured-runtime.contract';
const version = () => ({ id: 'v', agentId: 'a', systemPrompt: 'Answer from permitted sources', modelConfig: { provider: 'qwen', maxTokens: 64, temperature: 0 }, runtimeConfig: { adapter: 'single-agent-v1', maxEstimatedCostCny: 0.05, maxDurationMs: 1000 }, knowledgeBindings: { collectionIds: ['private-articles'] } });
it('accepts only explicit bounded collection bindings for the configured single Agent', () => {
  expect(validateConfiguredVersion(version()).adapter).toBe('single-agent-v1');
});
it.each([{ collectionIds: ['same', 'same'] }, { collectionIds: Array.from({ length: 6 }, (_, i) => `c${i}`) }, { resources: ['unscoped-bank'] }, { collectionIds: ['ok'], organizationId: 'forged' }])('rejects ambiguous, unbounded or unscoped knowledge bindings', knowledgeBindings => {
  expect(() => validateConfiguredVersion({ ...version(), knowledgeBindings })).toThrow();
});

import { ConfiguredRuntimeService } from './configured-runtime.service';
import { KnowledgeReadGate, KnowledgeReadTool } from './knowledge-read.tool';
import { RunBudgetService } from './run-budget.service';
import { ToolRunner } from './tool-runner.service';
import { ConflictException, NotFoundException } from '@nestjs/common';
jest.mock('../llm/llm.gateway.service', () => ({ LlmGatewayService: class {} }));
jest.mock('../llm/cost/llm-pricing-catalog.service', () => ({ LlmPricingCatalogService: class {} }));
jest.mock('./trace-event.service', () => ({ TraceEventService: class {} }));
function harness() {
  const run = { id: 'run', workspaceId: 'own-workspace', status: 'RUNNING', budget: { maxToolCalls: 1 } };
  const prisma = { run: { findFirst: jest.fn().mockImplementation(async () => run), findUnique: jest.fn().mockImplementation(async () => ({ budget: run.budget })), updateMany: jest.fn().mockResolvedValue({ count: 1 }) }, agentVersion: { findFirst: jest.fn() }, traceEvent: { count: jest.fn().mockResolvedValue(1) } };
  const gateway = { getConfiguredModels: () => [{ provider: 'qwen', model: 'synthetic', enabled: true }], chat: jest.fn().mockResolvedValue({ content: 'Grounded synthetic output', provider: 'qwen', model: 'synthetic', usage: { promptTokens: 100, completionTokens: 10 } }) };
  const pricing = { estimateCall: jest.fn().mockReturnValue({ status: 'available', totalCny: 0.001 }) }, trace = { append: jest.fn() };
  const data = { validateBindings: jest.fn(), contextForVersion: jest.fn().mockResolvedValue({ text: JSON.stringify([{ title: 'Article', content: 'PRIVATE_DATA_ONLY_FOR_AUTHORIZED_MODEL' }]), references: [{ collectionId: 'private-articles', recordId: 'record', versionId: 'record:2', revision: 2, contentHash: 'hash' }] }) };
  const gate = new KnowledgeReadGate();
  const knowledge = new KnowledgeReadTool(data as any, prisma as any);
  const tools = new ToolRunner(trace as any, { request: jest.fn().mockResolvedValue({}), resolve: jest.fn().mockResolvedValue({}) } as any, { enforceToolCall: jest.fn().mockResolvedValue(undefined) } as any);
  return { run, prisma, gateway, pricing, trace, data, gate, knowledge, tools, service: new ConfiguredRuntimeService(prisma as any, gateway as any, pricing as any, trace as any, data as any, tools, knowledge, gate) };
}
it('denies missing or revoked collection authorization during preparation before Gateway', async () => {
  const h = harness();h.data.validateBindings.mockRejectedValue(new NotFoundException());
  await expect(h.service.prepare(version(), 'own-workspace')).rejects.toMatchObject({ status: 404 });
  expect(h.gateway.chat).not.toHaveBeenCalled();
});
it('rechecks access during execution, so permission granted during preparation cannot bypass revocation', async () => {
  const h = harness(), v = version();const prepared = await h.service.prepare(v, 'own-workspace');
  h.data.contextForVersion.mockRejectedValue(new NotFoundException());
  await expect(h.service.execute('owner', h.run, v, { message: 'Article' }, prepared)).rejects.toMatchObject({ status: 404 });
  expect(h.gateway.chat).not.toHaveBeenCalled();expect(h.pricing.estimateCall).not.toHaveBeenCalled();
});
it('includes source bytes in the cost reservation and records references without putting private content in Trace', async () => {
  const h = harness(), v = version();const prepared = await h.service.prepare(v, 'own-workspace');
  await h.service.execute('owner', h.run, v, { message: 'Article' }, prepared);
  expect(h.data.contextForVersion).toHaveBeenCalledWith('owner', 'own-workspace', 'v', 'Article');
  const request = h.gateway.chat.mock.calls[0][0];expect(request.messages).toHaveLength(3);
  expect(request.messages[1].content).toContain('PRIVATE_DATA_ONLY_FOR_AUTHORIZED_MODEL');
  expect(h.pricing.estimateCall.mock.calls[0][0].promptTokens).toBeGreaterThan(Buffer.byteLength(request.messages.map((m: any) => m.content).join(''), 'utf8'));
  const event = h.trace.append.mock.calls.find(([, event]) => event.type === 'tool.result')![1];
  expect(event.payload.output.references[0]).toMatchObject({ versionId: 'record:2', revision: 2 });
  expect(event.payload.output).not.toHaveProperty('text');
  expect(h.trace.append.mock.calls.map(([, event]) => event.type)).toEqual(expect.arrayContaining(['tool.call', 'approval.requested', 'approval.resolved', 'tool.result']));
  expect(JSON.stringify(h.trace.append.mock.calls)).not.toContain('PRIVATE_DATA_ONLY_FOR_AUTHORIZED_MODEL');
});
it('a workflow authorizes each node’s own bindings and cannot pool collections on the parent', async () => {
  const h = harness();const child = { ...version(), status: 'PUBLISHED' };h.prisma.agentVersion.findFirst.mockResolvedValue(child);
  const flow = { ...version(), knowledgeBindings: {}, modelConfig: {}, runtimeConfig: { adapter: 'finite-workflow-v1', maxEstimatedCostCny: 0.05, maxDurationMs: 1000, nodes: [{ id: 'node-one', agentVersionId: child.id, inputFrom: 'input' }] } };
  h.data.validateBindings.mockRejectedValue(new NotFoundException());
  await expect(h.service.prepare(flow, 'own-workspace', false, true)).rejects.toMatchObject({ status: 404 });
  expect(h.gateway.chat).not.toHaveBeenCalled();
  expect(() => validateConfiguredVersion({ ...flow, knowledgeBindings: { collectionIds: ['private-articles'] } })).toThrow();
});
it.each(['tool.result', 'model.start'])('blocks dispatch when access is revoked while persisting %s', async eventType => {
  const h = harness(), v = version();
  const prepared = await h.service.prepare(v, 'own-workspace');
  h.trace.append.mockImplementation(async (_id, event) => {
    if (event.type === eventType) h.data.validateBindings.mockRejectedValue(new NotFoundException());
  });
  await expect(h.service.execute('owner', h.run, v, { message: 'Article' }, prepared)).rejects.toMatchObject({ status: 404 });
  expect(h.gateway.chat).not.toHaveBeenCalled();
});
it('stops before the model when the read-only knowledge tool is disabled, cancelled, or fails', async () => {
  const definition = version();
  const allowed = harness();
  const prepared = await allowed.service.prepare(definition, 'own-workspace');
  await allowed.service.execute('owner', allowed.run, definition, { message: 'Article' }, prepared);
  allowed.gate.setEnabled(false);
  await expect(allowed.service.execute('owner', allowed.run, definition, { message: 'Article' }, prepared)).rejects.toMatchObject({ status: 409 });
  expect(allowed.data.contextForVersion).toHaveBeenCalledTimes(1);
  expect(allowed.gateway.chat).toHaveBeenCalledTimes(1);

  const cancelled = harness();
  cancelled.data.contextForVersion.mockImplementation(async () => {
    cancelled.run.cancelRequestedAt = new Date();
    return { text: 'PRIVATE_DATA_ONLY_FOR_AUTHORIZED_MODEL', references: [] };
  });
  await expect(cancelled.service.execute('owner', cancelled.run, definition, { message: 'Article' }, prepared)).rejects.toThrow('运行已取消');
  expect(cancelled.gateway.chat).not.toHaveBeenCalled();

  const failed = harness();
  failed.data.contextForVersion.mockRejectedValue(new Error('store unavailable'));
  await expect(failed.service.execute('owner', failed.run, definition, { message: 'Article' }, prepared)).rejects.toBeInstanceOf(ConflictException);
  expect(failed.gateway.chat).not.toHaveBeenCalled();
});
it('records the call and refuses it when the persisted tool budget is already spent', async () => {
  const h = harness(), definition = version();
  const prepared = await h.service.prepare(definition, 'own-workspace');
  h.prisma.traceEvent.count.mockResolvedValue(2);
  const tools = new ToolRunner(h.trace as any, { request: jest.fn(), resolve: jest.fn() } as any, new RunBudgetService(h.prisma as any));
  const service = new ConfiguredRuntimeService(h.prisma as any, h.gateway as any, h.pricing as any, h.trace as any, h.data as any, tools, h.knowledge, h.gate);
  await expect(service.execute('owner', h.run, definition, { message: 'Article' }, prepared)).rejects.toMatchObject({ status: 409 });
  expect(h.data.contextForVersion).not.toHaveBeenCalled();
  expect(h.gateway.chat).not.toHaveBeenCalled();
  expect(h.trace.append.mock.calls.map(([, event]) => event.type)).toEqual(['tool.call', 'tool.result']);
  expect(h.trace.append.mock.calls[1][1].payload.error.code).toBe('BUDGET');
});
it('reads a workflow node through ToolRunner on that child run, not the parent', async () => {
  const h = harness();
  const child = { ...version(), id: 'child-version', status: 'PUBLISHED' };
  h.prisma.agentVersion.findFirst.mockResolvedValue(child);
  h.prisma.run.create = jest.fn(async ({ data }) => ({ ...data, id: 'child-run', status: 'RUNNING' }));
  const flow = { ...version(), id: 'flow', knowledgeBindings: {}, modelConfig: {}, runtimeConfig: { adapter: 'finite-workflow-v1', maxEstimatedCostCny: 0.05, maxDurationMs: 1000, nodes: [{ id: 'node-one', agentVersionId: child.id, inputFrom: 'input' }] } };
  const prepared = await h.service.prepare(flow, 'own-workspace', false, true);
  h.run.budget = { maxToolCalls: 0 };
  await h.service.execute('owner', h.run, flow, { message: 'Article' }, prepared);
  expect(h.data.contextForVersion).toHaveBeenCalledWith('owner', 'own-workspace', 'child-version', 'Article');
  expect(h.trace.append.mock.calls.find(([, event]) => event.type === 'tool.call')?.[0]).toBe('child-run');
  expect(h.gateway.chat).toHaveBeenCalledTimes(1);
});
it('refuses a knowledge read before any lookup when the run has no tool budget or ToolRunner', async () => {
  const h = harness(), definition = version();
  const prepared = await h.service.prepare(definition, 'own-workspace');
  h.run.budget = { maxToolCalls: 0 };
  await expect(h.service.execute('owner', h.run, definition, { message: 'Article' }, prepared)).rejects.toMatchObject({ status: 409 });
  const unwired = new ConfiguredRuntimeService(h.prisma as any, h.gateway as any, h.pricing as any, h.trace as any, h.data as any);
  h.run.budget = { maxToolCalls: 1 };
  await expect(unwired.execute('owner', h.run, definition, { message: 'Article' }, prepared)).rejects.toThrow('只读知识工具未接入');
  expect(h.data.contextForVersion).not.toHaveBeenCalled();
  expect(h.gateway.chat).not.toHaveBeenCalled();
});
