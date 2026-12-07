import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { AgentTeamWorkspace } from '../../agent-lab/src/AgentTeamWorkspace';

const apiMock = vi.fn();
vi.mock('../../agent-lab/src/api', () => ({
  api: (...args: unknown[]) => apiMock(...args),
}));

describe('AgentTeamWorkspace (Phase 2B multi-role stateful workbench)', () => {
  beforeEach(() => {
    apiMock.mockReset();
  });

  it('renders HR, Interviewer, Evaluator role cards and cyclic routing table', () => {
    render(<AgentTeamWorkspace />);
    expect(screen.getByText('多角色有状态编排（agent-team-v1）')).toBeTruthy();
    expect(screen.getByText('HR 简历解析')).toBeTruthy();
    expect(screen.getByText('技术面试官')).toBeTruthy();
    expect(screen.getByText('专业测评员')).toBeTruthy();
    expect(screen.getByText('lastScore lt 60')).toBeTruthy();
    expect(screen.getByText('difficulty -1 (范围 1~5)')).toBeTruthy();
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
});
