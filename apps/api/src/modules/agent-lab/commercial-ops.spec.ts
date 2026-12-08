import { CreditsService } from './credits.service';
import { OtelGenAiTracer } from './otel-genai.tracer';

function createCreditsHarness() {
  const accounts = new Map<string, any>();
  const ledgers: any[] = [];
  let seq = 1;

  const prisma: any = {
    $transaction: async (fn: (tx: any) => Promise<any>) => fn(prisma),
    tenantCreditAccount: {
      findUnique: jest.fn(async ({ where }: any) => {
        if (where.organizationId) return accounts.get(where.organizationId) || null;
        return [...accounts.values()].find((a) => a.id === where.id) || null;
      }),
      findUniqueOrThrow: jest.fn(async ({ where }: any) => {
        const found = where.organizationId
          ? accounts.get(where.organizationId)
          : [...accounts.values()].find((a) => a.id === where.id);
        if (!found) throw new Error('Account not found');
        return found;
      }),
      create: jest.fn(async ({ data }: any) => {
        const row = { id: `acc-${seq++}`, createdAt: new Date(), updatedAt: new Date(), ...data };
        accounts.set(row.organizationId, row);
        return row;
      }),
      update: jest.fn(async ({ where, data }: any) => {
        const existing = [...accounts.values()].find((a) => a.id === where.id);
        const updated = { ...existing, ...data, updatedAt: new Date() };
        accounts.set(updated.organizationId, updated);
        return updated;
      }),
      updateMany: jest.fn(async ({ where, data }: any) => {
        const round = (n: number) => Math.round(n * 10000) / 10000;
        const matched = [...accounts.values()].filter((a) => {
          if (where.id && a.id !== where.id) return false;
          if (where.organizationId && a.organizationId !== where.organizationId) return false;
          if (where.balanceCny?.gte !== undefined && a.balanceCny < where.balanceCny.gte) return false;
          return true;
        });
        for (const existing of matched) {
          const next: any = { ...existing, updatedAt: new Date() };
          for (const [k, v] of Object.entries<any>(data)) {
            if (v && typeof v === 'object' && 'increment' in v) {
              next[k] = round((next[k] ?? 0) + v.increment);
            } else if (v && typeof v === 'object' && 'decrement' in v) {
              next[k] = round((next[k] ?? 0) - v.decrement);
            } else {
              next[k] = v;
            }
          }
          accounts.set(next.organizationId, next);
        }
        return { count: matched.length };
      }),
    },
    tenantCreditLedger: {
      findFirst: jest.fn(async ({ where }: any) =>
        ledgers.find((l) => l.organizationId === where.organizationId && l.idempotencyKey === where.idempotencyKey) || null,
      ),
      findMany: jest.fn(async ({ where }: any) =>
        ledgers.filter((l) => l.organizationId === where.organizationId).reverse(),
      ),
      create: jest.fn(async ({ data }: any) => {
        const row = { id: `led-${seq++}`, createdAt: new Date(), ...data };
        ledgers.push(row);
        return row;
      }),
    },
  };

  return { service: new CreditsService(prisma), accounts, ledgers };
}

describe('Phase 3B: CreditsService & OtelGenAiTracer', () => {
  it('supports idempotent reserve -> settle (auto refunding unused reserve) -> failure refund', async () => {
    const { service } = createCreditsHarness();
    const initial = await service.getAccountSummary('org-1');
    expect(initial.account.balanceCny).toBe(10);
    expect(initial.account.planTier).toBe('FREE');

    // Reserve ¥2.00
    const r1 = await service.reserveCredits(
      { amountCny: 2, referenceType: 'team-session', referenceId: 's1', idempotencyKey: 'res-s1' },
      'org-1',
    );
    expect(r1.reused).toBe(false);
    expect(r1.account.balanceCny).toBe(8);
    expect(r1.account.reservedCny).toBe(2);

    // Duplicate reserve with same idempotencyKey must NOT double-charge
    const r1Dup = await service.reserveCredits(
      { amountCny: 2, referenceType: 'team-session', referenceId: 's1', idempotencyKey: 'res-s1' },
      'org-1',
    );
    expect(r1Dup.reused).toBe(true);
    expect(r1Dup.account.balanceCny).toBe(8);

    // Settle actual ¥0.35 -> refunds ¥1.65 automatically back to balance (8 + 1.65 = 9.65)
    const settled = await service.settleCredits(
      { reservedCny: 2, actualCny: 0.35, referenceType: 'team-session', referenceId: 's1', idempotencyKey: 'set-s1' },
      'org-1',
    );
    expect(settled.account.balanceCny).toBe(9.65);
    expect(settled.account.reservedCny).toBe(0);
    expect(settled.account.totalSpentCny).toBe(0.35);

    // Grant PRO plan + ¥200
    const granted = await service.grantCredits(
      { amountCny: 200, planTier: 'PRO', note: '商用升级', idempotencyKey: 'grant-pro-1' },
      'org-1',
    );
    expect(granted.account.planTier).toBe('PRO');
    expect(granted.account.balanceCny).toBe(209.65);

    // Reserve ¥1.00 then full failure refund
    await service.reserveCredits(
      { amountCny: 1, referenceType: 'team-session', referenceId: 's2', idempotencyKey: 'res-s2' },
      'org-1',
    );
    const refunded = await service.refundCredits(
      { amountCny: 1, referenceType: 'team-session', referenceId: 's2', idempotencyKey: 'ref-s2' },
      'org-1',
    );
    expect(refunded.account.balanceCny).toBe(209.65);
    expect(refunded.account.reservedCny).toBe(0);
  });

  it('prevents concurrent overspend via atomic conditional UPDATE ... WHERE balanceCny >= amountCny', async () => {
    const { service } = createCreditsHarness();
    // Default FREE account starts with ¥10.00
    await service.getOrCreateAccount('org-race');

    // Launch two concurrent ¥6.00 reserves against ¥10.00 balance
    const results = await Promise.allSettled([
      service.reserveCredits(
        { amountCny: 6, referenceType: 'agent-team-turn', referenceId: 's-race-1', idempotencyKey: 'race-1' },
        'org-race',
      ),
      service.reserveCredits(
        { amountCny: 6, referenceType: 'agent-team-turn', referenceId: 's-race-2', idempotencyKey: 'race-2' },
        'org-race',
      ),
    ]);

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason?.message).toContain('可用额度不足');

    const summary = await service.getAccountSummary('org-race');
    expect(summary.account.balanceCny).toBe(4);
    expect(summary.account.reservedCny).toBe(6);
  });

  it('aggregates OpenTelemetry GenAI spans into TTFT P50/P95, errorRate and promptCacheHitRate', () => {
    const tracer = new OtelGenAiTracer();
    tracer.recordSpan({
      operationName: 'agent_team.role.interviewer',
      provider: 'deepseek',
      model: 'deepseek-chat',
      roleId: 'interviewer',
      inputTokens: 1000,
      outputTokens: 200,
      cachedTokens: 600,
      ttftMs: 900,
      durationMs: 4200,
      costCny: 0.012,
      status: 'ok',
    });
    tracer.recordSpan({
      operationName: 'agent_team.role.interviewer',
      provider: 'deepseek',
      model: 'deepseek-chat',
      roleId: 'interviewer',
      inputTokens: 1000,
      outputTokens: 180,
      cachedTokens: 400,
      ttftMs: 1400,
      durationMs: 5500,
      costCny: 0.014,
      status: 'ok',
    });
    tracer.recordSpan({
      operationName: 'agent_team.role.evaluator',
      provider: 'deepseek',
      model: 'deepseek-chat',
      roleId: 'evaluator',
      inputTokens: 500,
      outputTokens: 0,
      cachedTokens: 0,
      durationMs: 3100,
      status: 'error',
      errorMessage: 'upstream timeout',
    });

    const sli = tracer.getSliSummary();
    expect(sli.sampledSpans).toBe(3);
    expect(sli.ttftP50Ms).toBe(900);
    expect(sli.ttftP95Ms).toBe(1400);
    expect(sli.promptCacheHitRate).toBe(40);
    expect(sli.errorRate).toBeCloseTo(33.33, 1);
    expect(sli.sampledCostCny).toBe(0.026);
    expect(sli.recentSpans[0].attributes['gen_ai.system']).toBe('deepseek');
  });
});
