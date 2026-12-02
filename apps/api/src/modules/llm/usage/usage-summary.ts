import {
  USAGE_PERIOD,
  USAGE_RESET_TIMEZONE,
  formatShanghaiReset,
  inHalfOpen,
  utcMonthPeriod,
  shanghaiDayWindow,
} from './usage-period';

export interface UsageMetric {
  status: 'none' | 'known' | 'unknown';
  value: number | null;
}

export interface UsageWindow {
  period: 'utc_calendar_month' | 'asia_shanghai_calendar_day';
  start: string;
  end: string;
  interview_count: UsageMetric;
  evaluation_count: UsageMetric;
  token_usage: UsageMetric;
  estimated_cost: UsageMetric;
  estimated_cost_currency: 'CNY';
  llm_call_count: UsageMetric;
}

export interface PracticeQuotaView {
  unit: 'interview_start';
  state: 'available' | 'exhausted' | 'unknown';
  interviewsUsed: number | null;
  interviewLimit: number | null;
  interviewsRemaining: number | null;
  blockedBy: 'USER' | 'ORGANIZATION' | null;
}

export interface CandidateUsageSummary {
  scope: 'USER';
  quotaScope: 'USER';
  period: typeof USAGE_PERIOD;
  resetTimezone: typeof USAGE_RESET_TIMEZONE;
  periodStart: string;
  periodEnd: string;
  resetsAt: string;
  resetTimeLabel: string;
  hasActivity: boolean;
  interview_count: number | null;
  evaluation_count: number | null;
  evaluation_status: UsageMetric['status'];
  token_usage: number | null;
  token_usage_status: UsageMetric['status'];
  estimated_cost: number | null;
  estimated_cost_status: UsageMetric['status'];
  estimated_cost_currency: 'CNY';
  llm_call_count: number | null;
  evaluation_has_unsuccessful: boolean;
  daily_usage: UsageWindow;
  monthly_usage: UsageWindow;
  practiceQuota: PracticeQuotaView;
  interviewsUsed: number | null;
  interviewLimit: number | null;
  interviewsRemaining: number | null;
}

export interface UsageLedgerRow {
  id: string;
  userId: string;
  organizationId: string;
  type: 'LLM_CALL' | 'INTERVIEW_START' | string;
  units: number | null;
  createdAt: Date;
  periodStart: Date;
  interviewId?: string | null;
  metadata?: unknown;
}

export interface UsageSessionRow {
  interviewId: string;
  userId: string;
  organizationId: string;
  llmCalls: number;
  totalTokens: number | null;
  estimatedCostCny: number | null;
  costStatus: string | null;
  startedAt: Date;
}

export interface UsageEvaluationRow {
  userId: string;
  organizationId: string;
  status: string;
  createdAt: Date;
}

export interface UsageSummaryInput {
  now: Date;
  userId: string;
  organizationId: string;
  orgInterviewLimit: number | null;
  orgInterviewUnits: number | null;
  userInterviewLimit: number | null;
  ledger: UsageLedgerRow[];
  sessions: UsageSessionRow[];
  evaluations: UsageEvaluationRow[];
}

const NONE: UsageMetric = { status: 'none', value: null };
const UNKNOWN: UsageMetric = { status: 'unknown', value: null };

interface TokenUsage {
  promptTokens: number;
  completionTokens: number;
}

interface CallMetadata {
  estimatedCostCny: number | null;
  usage: TokenUsage | null;
  hasMetadata: boolean;
}

function owned<T extends { userId: string; organizationId: string }>(rows: T[], userId: string, organizationId: string): T[] {
  return rows.filter(row => row.userId === userId && row.organizationId === organizationId);
}

function dedupeLedger(rows: UsageLedgerRow[]): UsageLedgerRow[] {
  return [...new Map(rows.map(row => [row.id, row])).values()];
}

function readMetadata(value: unknown): CallMetadata {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { estimatedCostCny: null, usage: null, hasMetadata: false };
  }
  const record = value as Record<string, unknown>;
  const cost = record.estimatedCostCny;
  const usage = record.usage;
  let tokens: TokenUsage | null = null;
  if (usage && typeof usage === 'object' && !Array.isArray(usage)) {
    const prompt = (usage as Record<string, unknown>).promptTokens;
    const completion = (usage as Record<string, unknown>).completionTokens;
    if (Number.isInteger(prompt) && Number(prompt) >= 0 && Number.isInteger(completion) && Number(completion) >= 0) {
      tokens = { promptTokens: Number(prompt), completionTokens: Number(completion) };
    }
  }
  return {
    estimatedCostCny: typeof cost === 'number' && Number.isFinite(cost) && cost >= 0 ? cost : null,
    usage: tokens,
    hasMetadata: true,
  };
}

function sumUnits(rows: UsageLedgerRow[]): UsageMetric {
  if (!rows.length) return NONE;
  let total = 0;
  for (const row of rows) {
    if (!Number.isInteger(row.units) || Number(row.units) < 0) return UNKNOWN;
    total += Number(row.units);
  }
  return { status: 'known', value: total };
}

function evaluationMetric(rows: UsageEvaluationRow[]): { metric: UsageMetric; hasUnsuccessful: boolean } {
  if (!rows.length) return { metric: NONE, hasUnsuccessful: false };
  const succeeded = rows.filter(row => row.status === 'SUCCEEDED');
  const unsuccessful = rows.some(row => row.status !== 'SUCCEEDED');
  if (!succeeded.length) return { metric: UNKNOWN, hasUnsuccessful: unsuccessful };
  return { metric: { status: 'known', value: succeeded.length }, hasUnsuccessful: unsuccessful };
}

function sessionTokensKnown(session: UsageSessionRow | undefined): number | null {
  if (!session || !Number.isInteger(session.llmCalls) || session.llmCalls <= 0) return null;
  if (!Number.isInteger(session.totalTokens) || Number(session.totalTokens) < 0) return null;
  return Number(session.totalTokens);
}

function sessionCostKnown(session: UsageSessionRow | undefined): number | null {
  if (!session || !Number.isInteger(session.llmCalls) || session.llmCalls <= 0) return null;
  if (session.costStatus !== 'available' || typeof session.estimatedCostCny !== 'number' || !Number.isFinite(session.estimatedCostCny) || session.estimatedCostCny < 0) return null;
  return session.estimatedCostCny;
}

function callUnits(row: UsageLedgerRow): number | null {
  if (!Number.isInteger(row.units) || Number(row.units) < 0) return null;
  return Number(row.units);
}

function measureActivity(calls: UsageLedgerRow[], sessions: UsageSessionRow[]): { tokens: UsageMetric; cost: UsageMetric } {
  const billableSessions = sessions.filter(session => Number.isInteger(session.llmCalls) && session.llmCalls > 0);
  if (!calls.length && !billableSessions.length) return { tokens: NONE, cost: NONE };
  const sessionById = new Map(sessions.map(session => [session.interviewId, session]));
  let tokens = 0;
  let tokenKnown = true;
  let tokenAny = false;
  let cost = 0;
  let costKnown = true;
  let costAny = false;
  // reserveLlm writes LLM_CALL without an interview id. The ledger unique key is
  // (interviewId, type), so those reservations cannot be linked per call. Their
  // verified totals live on SessionCost when llmCalls covers the reservation count.
  let unlinkedTokenUnits = 0;
  let unlinkedCostUnits = 0;
  const needsSessionTokens = new Set<string>();
  const needsSessionCost = new Set<string>();
  const coveredTokenSessions = new Set<string>();
  const coveredCostSessions = new Set<string>();

  for (const call of calls) {
    const units = callUnits(call);
    const meta = readMetadata(call.metadata);
    if (units === null) { tokenKnown = false; costKnown = false; continue; }
    if (meta.usage) {
      tokenAny = true;
      tokens += meta.usage.promptTokens + meta.usage.completionTokens;
      if (call.interviewId) coveredTokenSessions.add(call.interviewId);
    } else if (call.interviewId) needsSessionTokens.add(call.interviewId);
    else unlinkedTokenUnits += units;

    if (meta.hasMetadata && meta.estimatedCostCny !== null) {
      costAny = true;
      cost += meta.estimatedCostCny;
      if (call.interviewId) coveredCostSessions.add(call.interviewId);
    } else if (call.interviewId) needsSessionCost.add(call.interviewId);
    else unlinkedCostUnits += units;
  }

  for (const interviewId of needsSessionTokens) {
    const value = sessionTokensKnown(sessionById.get(interviewId));
    if (value === null) tokenKnown = false;
    else { tokenAny = true; tokens += value; }
  }
  for (const interviewId of needsSessionCost) {
    const value = sessionCostKnown(sessionById.get(interviewId));
    if (value === null) costKnown = false;
    else { costAny = true; cost += value; }
  }

  let tokenCoveredCalls = 0;
  let costCoveredCalls = 0;
  for (const session of billableSessions) {
    if (!needsSessionTokens.has(session.interviewId) && !coveredTokenSessions.has(session.interviewId)) {
      const value = sessionTokensKnown(session);
      if (value === null) tokenKnown = false;
      else { tokenAny = true; tokens += value; tokenCoveredCalls += session.llmCalls; }
    }
    if (!needsSessionCost.has(session.interviewId) && !coveredCostSessions.has(session.interviewId)) {
      const value = sessionCostKnown(session);
      if (value === null) costKnown = false;
      else { costAny = true; cost += value; costCoveredCalls += session.llmCalls; }
    }
  }
  if (unlinkedTokenUnits > tokenCoveredCalls) tokenKnown = false;
  if (unlinkedCostUnits > costCoveredCalls) costKnown = false;

  return {
    tokens: !tokenKnown ? UNKNOWN : tokenAny ? { status: 'known', value: tokens } : NONE,
    cost: !costKnown ? UNKNOWN : costAny ? { status: 'known', value: cost } : NONE,
  };
}

function windowMetrics(
  period: UsageWindow['period'],
  start: Date,
  end: Date,
  ledger: UsageLedgerRow[],
  sessions: UsageSessionRow[],
  evaluations: UsageEvaluationRow[],
  selectLedger: (row: UsageLedgerRow) => boolean,
  selectInstant: (at: Date) => boolean,
): UsageWindow {
  const interviews = ledger.filter(row => row.type === 'INTERVIEW_START' && selectLedger(row));
  const calls = ledger.filter(row => row.type === 'LLM_CALL' && selectLedger(row));
  const windowSessions = sessions.filter(row => selectInstant(row.startedAt));
  const windowEvaluations = evaluations.filter(row => selectInstant(row.createdAt));
  const activity = measureActivity(calls, windowSessions);
  const evaluation = evaluationMetric(windowEvaluations);
  return {
    period,
    start: start.toISOString(),
    end: end.toISOString(),
    interview_count: sumUnits(interviews),
    evaluation_count: evaluation.metric,
    token_usage: activity.tokens,
    estimated_cost: activity.cost,
    estimated_cost_currency: 'CNY',
    llm_call_count: sumUnits(calls),
  };
}

function practiceQuota(userUsed: number | null, input: UsageSummaryInput): PracticeQuotaView {
  const orgLimit = input.orgInterviewLimit;
  const orgUsed = input.orgInterviewUnits;
  const userLimit = input.userInterviewLimit;
  if (userUsed === null || !Number.isInteger(orgLimit) || Number(orgLimit) < 0 || !Number.isInteger(orgUsed) || Number(orgUsed) < 0) {
    return { unit: 'interview_start', state: 'unknown', interviewsUsed: userUsed, interviewLimit: userLimit, interviewsRemaining: null, blockedBy: null };
  }
  const orgRemaining = Math.max(0, Number(orgLimit) - Number(orgUsed));
  const userRemaining = userLimit === null ? null : Math.max(0, userLimit - userUsed);
  const remaining = userRemaining === null ? orgRemaining : Math.min(userRemaining, orgRemaining);
  const blockedBy = remaining > 0 ? null : userRemaining !== null && userRemaining <= orgRemaining ? 'USER' : 'ORGANIZATION';
  const interviewLimit = userRemaining !== null && userRemaining <= orgRemaining ? userLimit : Number(orgLimit);
  return {
    unit: 'interview_start',
    state: remaining > 0 ? 'available' : 'exhausted',
    interviewsUsed: userUsed,
    interviewLimit,
    interviewsRemaining: remaining,
    blockedBy,
  };
}

export function buildUsageSummary(input: UsageSummaryInput): CandidateUsageSummary {
  const month = utcMonthPeriod(input.now);
  const day = shanghaiDayWindow(input.now);
  const ledger = dedupeLedger(owned(input.ledger, input.userId, input.organizationId));
  const sessions = owned(input.sessions, input.userId, input.organizationId);
  const evaluations = owned(input.evaluations, input.userId, input.organizationId);
  const monthly = windowMetrics(
    'utc_calendar_month',
    month.periodStart,
    month.periodEnd,
    ledger,
    sessions,
    evaluations,
    row => row.periodStart.getTime() === month.periodStart.getTime(),
    at => inHalfOpen(at, month.periodStart, month.periodEnd),
  );
  const daily = windowMetrics(
    'asia_shanghai_calendar_day',
    day.start,
    day.end,
    ledger,
    sessions,
    evaluations,
    row => inHalfOpen(row.createdAt, day.start, day.end),
    at => inHalfOpen(at, day.start, day.end),
  );
  const monthlyEvaluations = evaluations.filter(row => inHalfOpen(row.createdAt, month.periodStart, month.periodEnd));
  const userUsed = monthly.interview_count.status === 'known'
    ? monthly.interview_count.value
    : monthly.interview_count.status === 'none' ? 0 : null;
  const quota = practiceQuota(userUsed, input);
  if (monthly.interview_count.status !== 'known') quota.interviewsUsed = null;
  const hasActivity = ledger.some(row => row.periodStart.getTime() === month.periodStart.getTime())
    || sessions.some(row => inHalfOpen(row.startedAt, month.periodStart, month.periodEnd) && row.llmCalls > 0)
    || monthlyEvaluations.length > 0;
  return {
    scope: 'USER',
    quotaScope: 'USER',
    period: USAGE_PERIOD,
    resetTimezone: USAGE_RESET_TIMEZONE,
    periodStart: month.periodStart.toISOString(),
    periodEnd: month.periodEnd.toISOString(),
    resetsAt: month.resetsAt.toISOString(),
    resetTimeLabel: formatShanghaiReset(month.resetsAt),
    hasActivity,
    interview_count: monthly.interview_count.value,
    evaluation_count: monthly.evaluation_count.value,
    evaluation_status: monthly.evaluation_count.status,
    token_usage: monthly.token_usage.value,
    token_usage_status: monthly.token_usage.status,
    estimated_cost: monthly.estimated_cost.value,
    estimated_cost_status: monthly.estimated_cost.status,
    estimated_cost_currency: 'CNY',
    llm_call_count: monthly.llm_call_count.value,
    evaluation_has_unsuccessful: evaluationMetric(monthlyEvaluations).hasUnsuccessful,
    daily_usage: daily,
    monthly_usage: monthly,
    practiceQuota: quota,
    interviewsUsed: quota.interviewsUsed,
    interviewLimit: quota.interviewLimit,
    interviewsRemaining: quota.interviewsRemaining,
  };
}
