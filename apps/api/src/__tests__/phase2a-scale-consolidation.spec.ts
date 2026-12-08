jest.mock('../modules/memory/long-term/milvus-memory.store', () => ({
  MilvusLongTermMemory: class {},
}));

import { resolveAppRole, shouldRunBackgroundWorkers } from '../common/app-role.util';
import { QdrantLongTermMemory } from '../modules/memory/long-term/qdrant-memory.store';
import { MemoryService } from '../modules/memory/memory.service';
import { LlmGatewayService } from '../modules/llm/llm.gateway.service';
import { tenantContext } from '../modules/organizations/tenant-context';

describe('Phase 2A: Qdrant Memory Convergence + Redis Distributed Circuit Breaker + APP_ROLE', () => {
  const originalBackend = process.env.MEMORY_VECTOR_BACKEND;
  const originalRole = process.env.APP_ROLE;

  afterEach(() => {
    if (originalBackend === undefined) delete process.env.MEMORY_VECTOR_BACKEND;
    else process.env.MEMORY_VECTOR_BACKEND = originalBackend;
    if (originalRole === undefined) delete process.env.APP_ROLE;
    else process.env.APP_ROLE = originalRole;
  });

  it('resolves APP_ROLE=api|worker|all and disables background workers in api-only replicas', () => {
    expect(resolveAppRole(undefined)).toBe('all');
    expect(shouldRunBackgroundWorkers('all')).toBe(true);
    expect(shouldRunBackgroundWorkers('worker')).toBe(true);
    expect(shouldRunBackgroundWorkers('api')).toBe(false);
    expect(resolveAppRole('invalid-role')).toBe('all');
  });

  it('converges long-term memory onto Qdrant with tenant organizationId + userId isolation by default', async () => {
    delete process.env.MEMORY_VECTOR_BACKEND;
    const points: any[] = [];
    const qdrantClient: any = {
      getCollections: jest.fn(async () => ({ collections: [{ name: 'interview_memories' }] })),
      createCollection: jest.fn(),
      upsert: jest.fn(async (_col: string, body: any) => {
        points.push(...body.points);
      }),
      search: jest.fn(async (_col: string, body: any) => {
        const must = body.filter.must;
        const org = must.find((m: any) => m.key === 'organizationId')?.match?.value;
        const uid = must.find((m: any) => m.key === 'userId')?.match?.value;
        return points
          .filter((p) => p.payload.organizationId === org && p.payload.userId === uid)
          .map((p) => ({ id: p.id, score: 0.92, payload: p.payload }));
      }),
      scroll: jest.fn(async () => ({ points })),
    };

    const qdrantService: any = { getClient: () => qdrantClient };
    const configService: any = { get: () => undefined };
    const llmGateway: any = { embedText: jest.fn(async () => new Array(1024).fill(0.1)) };

    const qdrantStore = new QdrantLongTermMemory(configService, qdrantService, llmGateway);
    const milvusStub: any = { memorize: jest.fn(), recall: jest.fn(async () => []), getAll: jest.fn(async () => []) };
    const mem0Stub: any = { memorize: jest.fn(async () => undefined), recall: jest.fn(async () => []), getAll: jest.fn(async () => []) };
    const shortTermStub: any = { getRecentMessages: jest.fn(async () => []) };

    const memoryService = new MemoryService(shortTermStub, milvusStub, mem0Stub, qdrantStore);

    await tenantContext.run({ organizationId: 'org-alpha', userId: 'u1' }, async () => {
      await memoryService.memorize('u1', [{ role: 'user', content: '我熟悉 Redis 分布式熔断器设计' }]);
      const recalled = await memoryService.recall('u1', 'Redis 熔断器');
      expect(recalled).toHaveLength(1);
      expect(recalled[0].content).toContain('Redis 分布式熔断器设计');
    });

    // Different tenant must NOT see org-alpha's memory even with same userId
    await tenantContext.run({ organizationId: 'org-beta', userId: 'u1' }, async () => {
      const crossTenant = await memoryService.recall('u1', 'Redis 熔断器');
      expect(crossTenant).toHaveLength(0);
    });

    // Legacy Milvus must not have been touched when converged to Qdrant
    expect(milvusStub.memorize).not.toHaveBeenCalled();
    expect(milvusStub.recall).not.toHaveBeenCalled();
    expect(llmGateway.embedText).toHaveBeenCalled();
  });

  it('propagates OPEN circuit breaker state across API replicas via shared Redis', async () => {
    const sharedRedisMap = new Map<string, string>();
    const fakeRedis: any = {
      get: jest.fn(async (k: string) => sharedRedisMap.get(k) ?? null),
      set: jest.fn(async (k: string, v: string) => {
        sharedRedisMap.set(k, v);
      }),
    };

    const makeGateway = () => {
      const qwen: any = { name: 'qwen', defaultModel: 'qwen-plus', chat: jest.fn(), streamChat: jest.fn() };
      const deepseek: any = { name: 'deepseek', defaultModel: 'deepseek-chat', chat: jest.fn(), streamChat: jest.fn() };
      const langfuse: any = { traceLlmCall: jest.fn() };
      const promptCache: any = { inject: jest.fn((p: any) => p), getCacheMetrics: jest.fn(() => ({})) };
      const semanticCache: any = { get: jest.fn(async () => null), setAsync: jest.fn() };
      const costTracker: any = { recordLlmCall: jest.fn() };
      const quota: any = { reserveLlm: jest.fn(async (p: any) => p), getAnswerCacheLimits: jest.fn() };
      const gw = new LlmGatewayService(qwen, deepseek, langfuse, promptCache, semanticCache, costTracker, quota, undefined, fakeRedis);
      return { gw, qwen, deepseek };
    };

    const replicaA = makeGateway();
    const replicaB = makeGateway();

    // Trip DeepSeek circuit breaker on Replica A (3 consecutive transient 503 errors)
    for (let i = 0; i < 3; i++) {
      (replicaA.gw as any).recordProviderFailure('deepseek', { status: 503, message: 'upstream 503' });
    }
    // Wait a microtask for async Redis persist
    await new Promise((r) => setImmediate(r));
    expect(fakeRedis.set).toHaveBeenCalledWith('llm:cb:v1:deepseek', expect.stringContaining('"state":"OPEN"'), expect.any(Number));

    // Replica B syncs from shared Redis and immediately marks deepseek OPEN
    await replicaB.gw.syncCircuitStateFromRedis('deepseek');
    const summaryB = replicaB.gw.getRoutingSummary();
    expect(summaryB.distributedCircuitSync).toBe(true);
    expect(summaryB.providers.deepseek.circuitState).toBe('OPEN');
    expect((replicaB.gw as any).isProviderRoutable('deepseek')).toBe(false);
    expect((replicaB.gw as any).isProviderRoutable('qwen')).toBe(true);
  });
});
