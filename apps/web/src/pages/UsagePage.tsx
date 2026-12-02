import { useQuery } from '@tanstack/react-query';
import { PieChart } from 'lucide-react';
import { safeJson } from '../utils/safeJson';
import { type UsageMetric, type UsageSummary, type UsageWindow } from '../utils/training';

function isMetric(value: unknown): value is UsageMetric {
  if (!value || typeof value !== 'object') return false;
  const metric = value as UsageMetric;
  return (metric.status === 'none' || metric.status === 'known' || metric.status === 'unknown')
    && (metric.value === null || typeof metric.value === 'number');
}

function isWindow(value: unknown): value is UsageWindow {
  if (!value || typeof value !== 'object') return false;
  const window = value as UsageWindow;
  return isMetric(window.interview_count) && isMetric(window.evaluation_count) && isMetric(window.token_usage) && isMetric(window.estimated_cost) && isMetric(window.llm_call_count);
}

export function isUsageSummary(value: unknown): value is UsageSummary {
  if (!value || typeof value !== 'object') return false;
  const summary = value as UsageSummary;
  return summary.scope === 'USER'
    && summary.resetTimezone === 'Asia/Shanghai'
    && typeof summary.resetTimeLabel === 'string'
    && !!summary.practiceQuota
    && (summary.practiceQuota.state === 'available' || summary.practiceQuota.state === 'exhausted' || summary.practiceQuota.state === 'unknown')
    && isWindow(summary.monthly_usage)
    && isWindow(summary.daily_usage);
}

function formatCny(value: number): string {
  return `¥${value.toFixed(6).replace(/\.?0+$/, '')} CNY`;
}

function metricText(metric: UsageMetric, format: (value: number) => string): string {
  if (metric.status === 'unknown' || (metric.status === 'known' && metric.value === null)) return '未知';
  if (metric.status !== 'known' || metric.value === null) return '尚无记录';
  return format(metric.value);
}

function MetricCard({ label, metric, format, detail }: { label: string; metric: UsageMetric; format: (value: number) => string; detail: string }) {
  return <section className="studio-card usage-stat" aria-label={label}>
    <h2>{label}</h2>
    <p className="usage-value">{metricText(metric, format)}</p>
    <small>{detail}</small>
  </section>;
}

function UsageGrid({ window, title }: { window: UsageWindow; title: string }) {
  const empty = [window.interview_count, window.evaluation_count, window.token_usage, window.estimated_cost, window.llm_call_count]
    .every(metric => metric.status === 'none');
  return <section aria-label={title}>
    <h2 className="usage-section-title">{title}</h2>
    {empty ? <p className="studio-helper">这一时段还没有用量记录。</p> : <div className="usage-grid">
      <MetricCard label={title.startsWith('今日') ? '今日面试次数' : '本月面试次数'} metric={window.interview_count} format={value => `${value} 场`} detail="账本 INTERVIEW_START，单位：场" />
      <MetricCard label={title.startsWith('今日') ? '今日评价次数' : '本月评价次数'} metric={window.evaluation_count} format={value => `${value} 次`} detail="只计已成功的评价" />
      <MetricCard label={title.startsWith('今日') ? '今日调用次数' : '本月调用次数'} metric={window.llm_call_count} format={value => `${value} 次`} detail="模型调用次数，不是准备度" />
      <MetricCard label={title.startsWith('今日') ? '今日 token' : '本月 token'} metric={window.token_usage} format={value => `${value} token`} detail="只合计已核验的 token" />
      <MetricCard label={title.startsWith('今日') ? '今日已核验费用' : '已核验费用'} metric={window.estimated_cost} format={formatCny} detail="未知费用不会显示为 0" />
    </div>}
  </section>;
}

export function UsagePage() {
  const usageQuery = useQuery({
    queryKey: ['usage-summary'],
    queryFn: async () => {
      const response = await fetch('/api/usage/summary');
      const data = await safeJson(response);
      if (!response.ok || data?._error) throw new Error(data?.message || '无法读取使用量');
      if (!isUsageSummary(data)) throw new Error('使用量响应无法核对，请重新读取。');
      return data;
    },
  });

  if (usageQuery.isPending) {
    return <div className="studio-page usage-page"><p role="status" className="studio-card studio-empty"><span className="page-spinner-ring" aria-hidden="true" />正在读取使用量</p></div>;
  }
  if (usageQuery.isError || !usageQuery.data) {
    const message = usageQuery.error instanceof Error && usageQuery.error.message ? usageQuery.error.message : '使用量暂时无法读取。';
    return <div className="studio-page usage-page">
      <header className="studio-page-heading"><p className="studio-eyebrow">USAGE / 使用量</p><h1>使用量</h1></header>
      <p role="alert" className="studio-notice danger">{message}<button type="button" className="studio-button subtle" disabled={usageQuery.isFetching} onClick={() => void usageQuery.refetch()}>重新读取</button></p>
    </div>;
  }

  const summary = usageQuery.data;
  const quota = summary.practiceQuota!;
  const quotaText = quota.state === 'exhausted'
    ? '额度已用完'
    : quota.state === 'unknown' || quota.interviewsRemaining === null
      ? '暂时无法确认'
      : `还可开始 ${quota.interviewsRemaining} 场`;
  return <div className="studio-page usage-page">
    <header className="studio-page-heading">
      <p className="studio-eyebrow">USAGE / 使用量</p>
      <h1>使用量</h1>
      <p>这里只显示你自己的汇总。费用未知时不会写成 0，也不展示原始提问或供应商凭据。</p>
    </header>
    <section className="studio-card usage-stat usage-quota" aria-label="练习额度">
      <span className="studio-icon"><PieChart size={18} aria-hidden="true" /></span>
      <div>
        <h2>练习额度</h2>
        <p className="usage-value">{quotaText}</p>
        <small>重置时间 {summary.resetTimeLabel}（Asia/Shanghai）</small>
        {typeof quota.interviewLimit === 'number' && quota.state === 'available' ? <small>服务端上限 {quota.interviewLimit} 场 / UTC 自然月</small> : null}
      </div>
    </section>
    {!summary.hasActivity && <section className="studio-card studio-empty"><h2>本月还没有练习用量</h2><p>开始练习后，这里会显示面试次数、调用量、评价次数和已核验费用。</p></section>}
    {summary.hasActivity && <UsageGrid window={summary.monthly_usage!} title="本月用量" />}
    <UsageGrid window={summary.daily_usage!} title="今日用量（北京时间）" />
    <p className="usage-footnote">统计周期是 UTC 自然月，和练习配额使用同一本账。每日用量按 Asia/Shanghai 的日历日计算。重置时间也按北京时间显示。这些数字不是准备度，也不能代替供应商账单。</p>
  </div>;
}
