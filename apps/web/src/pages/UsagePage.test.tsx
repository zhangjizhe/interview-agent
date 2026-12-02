import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HomePage } from './HomePage';
import { UsagePage } from './UsagePage';
import type { UsageMetric, UsageSummary, UsageWindow } from '../utils/training';

const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
const metric = (status: UsageMetric['status'], value: number | null): UsageMetric => ({ status, value });
const emptyWindow = (): UsageWindow => ({
  interview_count: metric('none', null),
  evaluation_count: metric('none', null),
  token_usage: metric('none', null),
  estimated_cost: metric('none', null),
  llm_call_count: metric('none', null),
});

function summary(overrides: Partial<UsageSummary> = {}): UsageSummary {
  return {
    scope: 'USER',
    resetTimezone: 'Asia/Shanghai',
    resetTimeLabel: '2027-01-01 08:00（北京时间）',
    hasActivity: false,
    interview_count: null,
    evaluation_count: null,
    token_usage: null,
    estimated_cost: null,
    estimated_cost_status: 'none',
    practiceQuota: { state: 'available', interviewsRemaining: 3, interviewLimit: 3, interviewsUsed: null },
    monthly_usage: emptyWindow(),
    daily_usage: emptyWindow(),
    ...overrides,
  };
}

function renderPage(node: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><MemoryRouter>{node}</MemoryRouter></QueryClientProvider>);
}

afterEach(() => { cleanup(); localStorage.clear(); vi.unstubAllGlobals(); });

describe('使用量页', () => {
  it('空用量展示剩余额度和重置时间，不把缺失记成 0', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json(summary())));
    renderPage(<UsagePage />);
    expect(await screen.findByRole('heading', { name: '使用量' })).toBeVisible();
    expect(screen.getByRole('region', { name: '练习额度' })).toHaveTextContent('还可开始 3 场');
    expect(screen.getByRole('region', { name: '练习额度' })).toHaveTextContent('2027-01-01 08:00（北京时间）');
    expect(screen.getByText('本月还没有练习用量')).toBeVisible();
    expect(screen.queryByText('0 场')).toBeNull();
    expect(screen.queryByText(/¥0/)).toBeNull();
  });

  it('已核验用量按返回值展示', async () => {
    const monthly = emptyWindow();
    monthly.interview_count = metric('known', 2);
    monthly.evaluation_count = metric('known', 1);
    monthly.token_usage = metric('known', 120);
    monthly.estimated_cost = metric('known', 0.02);
    monthly.llm_call_count = metric('known', 4);
    vi.stubGlobal('fetch', vi.fn(async () => json(summary({
      hasActivity: true,
      interview_count: 2,
      interviewsUsed: 2,
      practiceQuota: { state: 'available', interviewsRemaining: 1, interviewLimit: 3, interviewsUsed: 2 },
      monthly_usage: monthly,
    }))));
    renderPage(<UsagePage />);
    expect(await screen.findByRole('region', { name: '本月面试次数' })).toHaveTextContent('2 场');
    expect(screen.getByRole('region', { name: '本月评价次数' })).toHaveTextContent('1 次');
    expect(screen.getByRole('region', { name: '本月 token' })).toHaveTextContent('120 token');
    expect(screen.getByRole('region', { name: '已核验费用' })).toHaveTextContent('¥0.02 CNY');
    expect(screen.getByRole('region', { name: '练习额度' })).toHaveTextContent('还可开始 1 场');
  });

  it('额度用尽和未知费用都不用 0 代替', async () => {
    const monthly = emptyWindow();
    monthly.interview_count = metric('known', 3);
    monthly.token_usage = metric('unknown', null);
    monthly.estimated_cost = metric('unknown', null);
    monthly.llm_call_count = metric('known', 2);
    vi.stubGlobal('fetch', vi.fn(async () => json(summary({
      hasActivity: true,
      practiceQuota: { state: 'exhausted', interviewsRemaining: 0, interviewLimit: 3, interviewsUsed: 3 },
      monthly_usage: monthly,
    }))));
    renderPage(<UsagePage />);
    expect(await screen.findByRole('region', { name: '练习额度' })).toHaveTextContent('额度已用完');
    expect(screen.getByRole('region', { name: '练习额度' })).toHaveTextContent('北京时间');
    expect(screen.getByRole('region', { name: '已核验费用' })).toHaveTextContent('未知');
    expect(screen.getByRole('region', { name: '本月 token' })).toHaveTextContent('未知');
    expect(screen.queryByText('0 场')).toBeNull();
    expect(screen.queryByText(/¥0/)).toBeNull();
  });

  it('接口失败时保持错误状态', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ message: '使用量服务暂不可用' }, 503)));
    renderPage(<UsagePage />);
    expect(await screen.findByRole('alert')).toHaveTextContent('使用量服务暂不可用');
    expect(screen.queryByText('0 场')).toBeNull();
    expect(screen.queryByText('还可开始')).toBeNull();
  });

  it('读数尚未返回时不渲染 0', async () => {
    let release!: (value: Response) => void;
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(resolve => { release = resolve; })));
    renderPage(<UsagePage />);
    expect(screen.getByRole('status')).toHaveTextContent('正在读取使用量');
    expect(screen.queryByText('0 场')).toBeNull();
    await act(async () => release(json(summary())));
    expect(await screen.findByText('本月还没有练习用量')).toBeVisible();
  });
});

describe('练习开始不能绕过服务端额度', () => {
  it('额度拒绝只展示服务端原因，不把结果当成可能已创建', async () => {
    localStorage.setItem('ia_access_token', 'SYNTHETIC');
    localStorage.setItem('ia_userId', 'fixture-owner');
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST') return json({ code: 'QUOTA_EXCEEDED', message: '本月练习额度已用完，剩余 0 场。重置时间 2027-01-01 08:00（北京时间）。', remaining: 0 }, 429);
      if (String(url).includes('/resumes/')) return json({ resumes: [{}] });
      if (String(url).endsWith('/target-jobs')) return json([{ id: 'job', title: 'Synthetic role', isActive: true }]);
      if (String(url).includes('/usage/')) return json(summary());
      return json([]);
    }));
    renderPage(<HomePage view="practice" />);
    const start = await screen.findByRole('button', { name: '开始面试' });
    await waitFor(() => expect(start).toBeEnabled());
    fireEvent.click(start);
    expect(await screen.findByRole('alert')).toHaveTextContent('重置时间 2027-01-01 08:00（北京时间）');
    expect(screen.queryByText(/请先查看面试记录核对/)).toBeNull();
  });
});
