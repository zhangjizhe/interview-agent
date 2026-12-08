import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { AgentTeamWorkspace } from '../../agent-lab/src/AgentTeamWorkspace';
import {
  requireTeamSessionReceipt,
  requireTeamEventsReceipt,
  TEAM_RECEIPT_UNCONFIRMED_MSG,
} from '../../agent-lab/src/team-session-receipt';
import { CommercialOpsPanel } from '../../agent-lab/src/CommercialOpsPanel';

const apiMock = vi.fn();
vi.mock('../../agent-lab/src/api', () => ({
  api: (...args: unknown[]) => apiMock(...args),
}));

describe('AgentTeamWorkspace & CommercialOpsPanel (90-point UI)', () => {
  beforeEach(() => {
    apiMock.mockReset();
  });

  it('renders live pipeline strip, interactive role add/remove and editable cyclic routing table', () => {
    render(<AgentTeamWorkspace />);
    expect(screen.getByText('多角色有状态编排（agent-team-v1）')).toBeTruthy();
    expect(screen.getAllByText('HR 简历解析').length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText('技术面试官').length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText('专业测评员').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText('difficulty -1 (范围 1~5)')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '+ 新增角色' }));
    expect(screen.getAllByText('自定义角色 4').length).toBeGreaterThanOrEqual(2);

    fireEvent.click(screen.getByRole('button', { name: '+ 新增路由规则' }));
    expect(screen.getByText('自定义状态调节')).toBeTruthy();
  });

  it('renders CommercialOpsPanel with Qdrant/Redis/SLI/Credits and supports granting credits', async () => {
    const billingResp = {
      account: { planTier: 'PRO', balanceCny: 120, reservedCny: 0.5, monthlyGrantCny: 200, totalSpentCny: 3.5 },
      entitlements: { maxConcurrentSessions: 20, maxTeamRoles: 10, monthlyGrantCny: 200, label: 'Pro 商用版' },
      unitEconomics: { avgCostPerSessionCny: 0.0703, estimatedRemainingSessions: 1706, settledSessionsSampled: 50 },
      recentLedgers: [{ id: 'l1', type: 'GRANT', amountCny: 100, balanceAfterCny: 120, note: '商用升级', createdAt: '2026-12-07T00:00:00Z' }],
    };
    const sliResp = {
      checkedAt: '2026-12-07T00:00:00Z',
      gateway: {
        configuredPrimary: 'deepseek',
        fallbackProvider: 'qwen',
        agentEngine: 'fast-dual',
        appRole: 'all',
        distributedCircuitSync: true,
        memoryVectorBackend: 'qdrant',
        providers: {},
      },
      sli: { otelExporterConfigured: false, sampledSpans: 12, errorRate: 0, ttftP50Ms: 920, ttftP95Ms: 1430, promptCacheHitRate: 42.5, sampledCostCny: 0.21 },
    };
    apiMock
      .mockResolvedValueOnce(billingResp)
      .mockResolvedValueOnce(sliResp)
      .mockResolvedValueOnce({ ok: true })
      .mockResolvedValueOnce({ ...billingResp, account: { ...billingResp.account, balanceCny: 170 } })
      .mockResolvedValueOnce(sliResp);

    render(<CommercialOpsPanel />);
    await waitFor(() => {
      expect(screen.getByText('¥120.00')).toBeTruthy();
      expect(screen.getByText('1430 ms')).toBeTruthy();
      expect(screen.getByText('向量库: QDRANT')).toBeTruthy();
      expect(screen.getByText('分布式熔断: Redis 已同步')).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: '发放 Credits & 同步套餐' }));
    await waitFor(() => {
      expect(screen.getByText('¥170.00')).toBeTruthy();
    });
  });

  it('starts a Team session, submits a candidate turn, and replays Postgres + Redis checkpoints', async () => {
    apiMock
      .mockResolvedValueOnce({
        id: 'sess-team-1',
        status: 'WAITING_INPUT',
        currentRoleId: 'interviewer',
        checkpointSeq: 4,
        turnCount: 0,
        maxTurns: 8,
        state: { difficulty: 3, candidateLevel: 'senior' },
        history: [{ seq: 3, kind: 'role', roleId: 'interviewer', roleLabel: '技术面试官', content: '请介绍 SSE 断流续传', createdAt: '2026-12-07T00:00:00Z' }],
      })
      .mockResolvedValueOnce({
        id: 'sess-team-1',
        status: 'WAITING_INPUT',
        currentRoleId: 'interviewer',
        checkpointSeq: 8,
        turnCount: 1,
        maxTurns: 8,
        state: { difficulty: 2, lastScore: 45 },
        history: [
          { seq: 3, kind: 'role', roleId: 'interviewer', roleLabel: '技术面试官', content: '请介绍 SSE 断流续传', createdAt: '2026-12-07T00:00:00Z' },
          { seq: 7, kind: 'role', roleId: 'interviewer', roleLabel: '技术面试官', content: '我们降一点难度继续聊', createdAt: '2026-12-07T00:00:10Z' },
        ],
      })
      .mockResolvedValueOnce([
        { seq: 9, type: 'delta', roleLabel: '技术面试官', text: 'Redis 补发帧内容' },
      ]);

    render(<AgentTeamWorkspace />);

    fireEvent.change(screen.getByPlaceholderText('输入已配置 agent-team-v1 的 Agent ID'), {
      target: { value: 'agent-team-demo' },
    });
    fireEvent.click(screen.getByRole('button', { name: '启动 Team 会话' }));

    await waitFor(() => {
      expect(screen.getByText(/会话 sess-team-1 · WAITING_INPUT/)).toBeTruthy();
    });

    fireEvent.change(screen.getByPlaceholderText(/会话处于 WAITING_INPUT 时/), {
      target: { value: '我对 Last-Event-ID 还不熟' },
    });
    fireEvent.click(screen.getByRole('button', { name: '提交回答并推进状态机' }));

    await waitFor(() => {
      expect(screen.getByText(/我们降一点难度继续聊/)).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Redis 增量补帧' }));
    await waitFor(() => {
      expect(screen.getByText(/Redis 补发帧内容/)).toBeTruthy();
    });
  });

  it('rejects start receipt when id is missing or status is invalid without showing 已启动', async () => {
    apiMock
      .mockResolvedValueOnce({
        status: 'WAITING_INPUT',
        checkpointSeq: 1,
      })
      .mockResolvedValueOnce({
        id: 'sess-bad-status',
        status: 'UNKNOWN_STATUS',
        checkpointSeq: 1,
      });

    render(<AgentTeamWorkspace />);
    fireEvent.change(screen.getByPlaceholderText('输入已配置 agent-team-v1 的 Agent ID'), {
      target: { value: 'agent-team-demo' },
    });

    fireEvent.click(screen.getByRole('button', { name: '启动 Team 会话' }));
    await waitFor(() => {
      expect(screen.getByRole('status').textContent).toContain(TEAM_RECEIPT_UNCONFIRMED_MSG);
    });
    expect(screen.getByRole('status').textContent).not.toContain('已启动');
    expect(screen.queryByText(/会话 .* · 检查点/)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '启动 Team 会话' }));
    await waitFor(() => {
      expect(screen.getByRole('status').textContent).toContain(TEAM_RECEIPT_UNCONFIRMED_MSG);
    });
    expect(screen.getByRole('status').textContent).not.toContain('已启动');
    expect(screen.queryByText(/sess-bad-status/)).toBeNull();
  });

  it('displays failure notice with error detail and recovery hint when turn returns FAILED', async () => {
    apiMock
      .mockResolvedValueOnce({
        id: 'sess-team-fail',
        status: 'WAITING_INPUT',
        currentRoleId: 'interviewer',
        checkpointSeq: 2,
        turnCount: 0,
        maxTurns: 8,
        state: { difficulty: 3 },
        history: [],
      })
      .mockResolvedValueOnce({
        id: 'sess-team-fail',
        status: 'FAILED',
        currentRoleId: 'evaluator',
        checkpointSeq: 4,
        turnCount: 1,
        maxTurns: 8,
        lastError: '模型调用超时',
        state: { difficulty: 3 },
        history: [],
      });

    render(<AgentTeamWorkspace />);
    fireEvent.change(screen.getByPlaceholderText('输入已配置 agent-team-v1 的 Agent ID'), {
      target: { value: 'agent-team-demo' },
    });
    fireEvent.click(screen.getByRole('button', { name: '启动 Team 会话' }));

    await waitFor(() => {
      expect(screen.getByText(/会话 sess-team-fail · WAITING_INPUT/)).toBeTruthy();
    });

    fireEvent.change(screen.getByPlaceholderText(/会话处于 WAITING_INPUT 时/), {
      target: { value: '候选人回答内容' },
    });
    fireEvent.click(screen.getByRole('button', { name: '提交回答并推进状态机' }));

    await waitFor(() => {
      const statusText = screen.getByRole('status').textContent || '';
      expect(statusText).toContain('FAILED');
      expect(statusText).toContain('模型调用超时');
      expect(statusText).toContain('Restore');
      expect(statusText).not.toContain('已推进');
    });
    expect(screen.getByText(/会话 sess-team-fail · FAILED/)).toBeTruthy();
  });

  it('verifies restore checkpoint receipt and rejects malformed Redis replay frames', async () => {
    apiMock
      .mockResolvedValueOnce({
        id: 'sess-restore-1',
        status: 'WAITING_INPUT',
        currentRoleId: 'interviewer',
        checkpointSeq: 5,
        turnCount: 2,
        maxTurns: 8,
        state: { difficulty: 4 },
        history: [
          { seq: 1, kind: 'user', content: 'hi', createdAt: '2026-12-07T00:00:00Z' },
        ],
      })
      .mockResolvedValueOnce([
        { seq: 'bad-seq', type: 'delta', text: 'invalid' },
      ]);

    render(<AgentTeamWorkspace />);
    fireEvent.change(screen.getByPlaceholderText('输入 Session ID 恢复断点'), {
      target: { value: 'sess-restore-1' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Postgres 恢复断点' }));

    await waitFor(() => {
      expect(screen.getByRole('status').textContent).toContain('已从 PostgreSQL 恢复会话 sess-restore-1');
    });

    fireEvent.click(screen.getByRole('button', { name: 'Redis 增量补帧' }));
    await waitFor(() => {
      const statusText = screen.getByRole('status').textContent || '';
      expect(statusText).toContain(TEAM_RECEIPT_UNCONFIRMED_MSG);
      expect(statusText).not.toContain('已从 Redis 增量补发');
    });
  });

  it('validates receipt invariants in requireTeamSessionReceipt and requireTeamEventsReceipt', () => {
    expect(() => requireTeamSessionReceipt({ id: '', status: 'RUNNING', checkpointSeq: 1 })).toThrow(
      TEAM_RECEIPT_UNCONFIRMED_MSG,
    );
    expect(() => requireTeamSessionReceipt({ id: 's1', status: 'WAITING_INPUT', checkpointSeq: Number.NaN })).toThrow(
      TEAM_RECEIPT_UNCONFIRMED_MSG,
    );
    expect(() =>
      requireTeamSessionReceipt({ id: 's2', status: 'WAITING_INPUT', checkpointSeq: 1 }, { expectedId: 's1' }),
    ).toThrow(TEAM_RECEIPT_UNCONFIRMED_MSG);
    expect(() =>
      requireTeamSessionReceipt({ id: 's1', status: 'WAITING_INPUT', checkpointSeq: 1 }, { requireTurnCount: true }),
    ).toThrow(TEAM_RECEIPT_UNCONFIRMED_MSG);
    expect(() => requireTeamEventsReceipt({ notAnArray: true })).toThrow(TEAM_RECEIPT_UNCONFIRMED_MSG);
    expect(() => requireTeamEventsReceipt([{ seq: '1', type: 'delta' }])).toThrow(TEAM_RECEIPT_UNCONFIRMED_MSG);
  });
});
