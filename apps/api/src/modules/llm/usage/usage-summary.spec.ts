import { buildUsageSummary, type UsageSummaryInput } from './usage-summary';
import { formatShanghaiReset, shanghaiDayWindow, utcMonthPeriod } from './usage-period';

const now = new Date('2026-12-15T03:00:00.000Z');
const month = utcMonthPeriod(now);

function input(overrides: Partial<UsageSummaryInput> = {}): UsageSummaryInput {
  return {
    now,
    userId: 'user-a',
    organizationId: 'org-a',
    orgInterviewLimit: 3,
    orgInterviewUnits: 0,
    userInterviewLimit: null,
    ledger: [],
    sessions: [],
    evaluations: [],
    ...overrides,
  };
}

function ledger(overrides: Record<string, unknown> = {}) {
  return {
    id: 'row-a',
    userId: 'user-a',
    organizationId: 'org-a',
    type: 'INTERVIEW_START',
    units: 1,
    createdAt: new Date('2026-12-02T00:00:00.000Z'),
    periodStart: month.periodStart,
    interviewId: 'interview-a',
    metadata: null,
    ...overrides,
  };
}

describe('候选人使用量聚合', () => {
  it('空用量不把次数、token 或费用记成 0', () => {
    const summary = buildUsageSummary(input());
    expect(summary.hasActivity).toBe(false);
    expect(summary.interview_count).toBeNull();
    expect(summary.evaluation_count).toBeNull();
    expect(summary.token_usage).toBeNull();
    expect(summary.estimated_cost).toBeNull();
    expect(summary.llm_call_count).toBeNull();
    expect(summary.interviewsUsed).toBeNull();
    expect(summary.monthly_usage.interview_count).toEqual({ status: 'none', value: null });
    expect(summary.monthly_usage.estimated_cost).toEqual({ status: 'none', value: null });
    expect(summary.daily_usage.token_usage).toEqual({ status: 'none', value: null });
    expect(summary.practiceQuota).toMatchObject({ state: 'available', interviewsRemaining: 3, interviewLimit: 3 });
    expect(JSON.stringify(summary)).not.toContain('"estimated_cost":0');
  });

  it('只统计本人本组织，并丢掉账本里的提问和凭据', () => {
    const summary = buildUsageSummary(input({
      orgInterviewUnits: 4,
      ledger: [
        ledger({ id: 'other-user', userId: 'user-b', units: 9, metadata: { prompt: 'secret prompt', apiKey: 'sk-secret' } }),
        ledger({ id: 'other-org', organizationId: 'org-b', units: 8 }),
        ledger({ id: 'own', units: 1, metadata: { prompt: 'secret prompt', apiKey: 'sk-secret' } }),
      ],
    }));
    expect(summary.interview_count).toBe(1);
    expect(summary.practiceQuota.interviewsRemaining).toBe(0);
    expect(summary.practiceQuota.state).toBe('exhausted');
    expect(summary.practiceQuota.blockedBy).toBe('ORGANIZATION');
    const body = JSON.stringify(summary);
    expect(body).not.toContain('secret prompt');
    expect(body).not.toContain('sk-secret');
    expect(body).not.toContain('user-b');
  });

  it('上月账本不占本月，上海日界可以落在上一个 UTC 月', () => {
    const boundary = new Date('2026-11-30T18:00:00.000Z');
    const november = utcMonthPeriod(boundary);
    const day = shanghaiDayWindow(boundary);
    const summary = buildUsageSummary(input({
      now: boundary,
      ledger: [
        ledger({ id: 'last-month', createdAt: new Date('2026-11-02T00:00:00.000Z'), periodStart: november.periodStart }),
        ledger({ id: 'shanghai-today', createdAt: new Date('2026-11-30T17:00:00.000Z'), periodStart: november.periodStart }),
        ledger({ id: 'next-utc-month', createdAt: new Date('2026-12-01T01:00:00.000Z'), periodStart: new Date('2026-12-01T00:00:00.000Z') }),
      ],
    }));
    expect(day.start.toISOString()).toBe('2026-11-30T16:00:00.000Z');
    expect(summary.interview_count).toBe(2);
    expect(summary.daily_usage.interview_count).toEqual({ status: 'known', value: 2 });
    expect(summary.periodStart).toBe('2026-11-01T00:00:00.000Z');
    expect(summary.resetTimeLabel).toContain('北京时间');
    expect(formatShanghaiReset(new Date('2026-12-01T00:00:00.000Z'))).toContain('08:00');
  });

  it('未知费用保持未知，不把缺证据的 0 加进合计', () => {
    const summary = buildUsageSummary(input({
      ledger: [
        ledger({ id: 'chat', type: 'LLM_CALL', metadata: null }),
        ledger({ id: 'priced', type: 'LLM_CALL', interviewId: null, metadata: { estimatedCostCny: 0.02, usage: { promptTokens: 10, completionTokens: 5 } } }),
      ],
      sessions: [{
        interviewId: 'interview-a', userId: 'user-a', organizationId: 'org-a', llmCalls: 1,
        totalTokens: 30, estimatedCostCny: 0, costStatus: 'unavailable', startedAt: new Date('2026-12-02T00:00:00.000Z'),
      }],
    }));
    expect(summary.estimated_cost_status).toBe('unknown');
    expect(summary.estimated_cost).toBeNull();
    expect(summary.estimated_cost).not.toBe(0);
    expect(summary.monthly_usage.estimated_cost.value).not.toBe(0);
    expect(summary.llm_call_count).toBe(2);
  });

  it('无面试编号的预留使用已核验会话合计，多出来的预留仍保持未知', () => {
    const covered = buildUsageSummary(input({
      ledger: [ledger({ id: 'chat', type: 'LLM_CALL', interviewId: null, metadata: null, units: 2 })],
      sessions: [{
        interviewId: 'interview-a', userId: 'user-a', organizationId: 'org-a', llmCalls: 2,
        totalTokens: 40, estimatedCostCny: 0.01, costStatus: 'available', startedAt: new Date('2026-12-02T00:00:00.000Z'),
      }],
    }));
    expect(covered.token_usage).toBe(40);
    expect(covered.token_usage_status).toBe('known');
    expect(covered.estimated_cost).toBeCloseTo(0.01);
    expect(covered.estimated_cost_status).toBe('known');

    const excess = buildUsageSummary(input({
      ledger: [ledger({ id: 'chat', type: 'LLM_CALL', interviewId: null, metadata: null, units: 3 })],
      sessions: [{
        interviewId: 'interview-a', userId: 'user-a', organizationId: 'org-a', llmCalls: 2,
        totalTokens: 40, estimatedCostCny: 0.01, costStatus: 'available', startedAt: new Date('2026-12-02T00:00:00.000Z'),
      }],
    }));
    expect(excess.token_usage).toBeNull();
    expect(excess.estimated_cost).toBeNull();
    expect(excess.estimated_cost).not.toBe(0);
  });

  it('已核验费用与 token 可以相加，失败评价不显示成 0 次成功', () => {
    const summary = buildUsageSummary(input({
      ledger: [ledger({ id: 'aux', type: 'LLM_CALL', interviewId: null, metadata: { estimatedCostCny: 0.02, usage: { promptTokens: 8, completionTokens: 0 } } })],
      sessions: [{
        interviewId: 'interview-a', userId: 'user-a', organizationId: 'org-a', llmCalls: 1,
        totalTokens: 12, estimatedCostCny: 0.01, costStatus: 'available', startedAt: new Date('2026-12-02T00:00:00.000Z'),
      }],
      evaluations: [
        { userId: 'user-a', organizationId: 'org-a', status: 'FAILED', createdAt: new Date('2026-12-03T00:00:00.000Z') },
        { userId: 'user-b', organizationId: 'org-a', status: 'SUCCEEDED', createdAt: new Date('2026-12-03T00:00:00.000Z') },
      ],
    }));
    expect(summary.token_usage).toBe(20);
    expect(summary.estimated_cost).toBeCloseTo(0.03);
    expect(summary.evaluation_status).toBe('unknown');
    expect(summary.evaluation_count).toBeNull();
    expect(summary.evaluation_has_unsuccessful).toBe(true);
  });

  it('个人配置额度比组织额度更紧时由个人上限决定剩余场次', () => {
    const summary = buildUsageSummary(input({
      orgInterviewLimit: 10,
      orgInterviewUnits: 1,
      userInterviewLimit: 2,
      ledger: [ledger({ units: 2 })],
    }));
    expect(summary.practiceQuota).toMatchObject({ state: 'exhausted', interviewsRemaining: 0, blockedBy: 'USER', interviewLimit: 2 });
  });
});
