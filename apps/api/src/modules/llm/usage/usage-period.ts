/** 练习配额沿用账本里的 UTC 自然月。给候选人看的重置时间换成 Asia/Shanghai。 */

export const USAGE_PERIOD = 'utc_calendar_month' as const;
export const USAGE_RESET_TIMEZONE = 'Asia/Shanghai' as const;
const SHANGHAI_OFFSET_MS = 8 * 60 * 60 * 1000;

export interface UtcMonthPeriod {
  periodStart: Date;
  periodEnd: Date;
  resetsAt: Date;
}

export function utcMonthPeriod(now: Date): UtcMonthPeriod {
  const periodStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const periodEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  return { periodStart, periodEnd, resetsAt: periodEnd };
}

export function shanghaiDayWindow(now: Date): { start: Date; end: Date } {
  const shifted = new Date(now.getTime() + SHANGHAI_OFFSET_MS);
  const start = Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate()) - SHANGHAI_OFFSET_MS;
  return { start: new Date(start), end: new Date(start + 24 * 60 * 60 * 1000) };
}

export function usageReadWindow(now: Date) {
  const month = utcMonthPeriod(now);
  const day = shanghaiDayWindow(now);
  return {
    month,
    day,
    start: new Date(Math.min(month.periodStart.getTime(), day.start.getTime())),
    end: new Date(Math.max(month.periodEnd.getTime(), day.end.getTime())),
  };
}

export function readUserInterviewLimit(raw: string | undefined | null): number | null {
  if (!raw) return null;
  const limit = Number(raw);
  return Number.isInteger(limit) && limit > 0 ? limit : null;
}

export function formatShanghaiReset(resetsAt: Date): string {
  const parts = new Intl.DateTimeFormat('zh-CN', {
    timeZone: USAGE_RESET_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(resetsAt);
  const pick = (type: Intl.DateTimeFormatPartTypes) => parts.find(part => part.type === type)?.value ?? '';
  return `${pick('year')}-${pick('month')}-${pick('day')} ${pick('hour')}:${pick('minute')}（北京时间）`;
}

export function inHalfOpen(at: Date, start: Date, end: Date): boolean {
  const time = at.getTime();
  return time >= start.getTime() && time < end.getTime();
}
