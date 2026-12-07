import { useState } from 'react';
import { api } from './api';
import './agent-team.css';

export interface TeamRoleDraft {
  id: string;
  label: string;
  agentVersionId: string;
  awaitUserInput: boolean;
  outputMode: 'text' | 'json';
  outputFields: string;
  fallbackPatch: string;
}

export interface TeamTransitionDraft {
  fromRoleId: string;
  field: string;
  op: 'always' | 'eq' | 'neq' | 'lt' | 'lte' | 'gt' | 'gte' | 'contains';
  value: string;
  stateDelta: string;
  toRoleId: string;
}

interface TeamSessionSnapshot {
  id: string;
  status: string;
  currentRoleId: string | null;
  checkpointSeq: number;
  turnCount: number;
  maxTurns: number;
  state: Record<string, unknown>;
  history: Array<{
    seq: number;
    kind: 'user' | 'role';
    roleId?: string;
    roleLabel?: string;
    content: string;
    guardrailFallback?: boolean;
    createdAt: string;
  }>;
}

const DEFAULT_ROLES: TeamRoleDraft[] = [
  {
    id: 'hr',
    label: 'HR 简历解析',
    agentVersionId: 'ver-hr-v1',
    awaitUserInput: false,
    outputMode: 'json',
    outputFields: 'candidateLevel,topicPool',
    fallbackPatch: '{"candidateLevel":"mid","topicPool":"general"}',
  },
  {
    id: 'interviewer',
    label: '技术面试官',
    agentVersionId: 'ver-interviewer-v1',
    awaitUserInput: true,
    outputMode: 'text',
    outputFields: '',
    fallbackPatch: '',
  },
  {
    id: 'evaluator',
    label: '专业测评员',
    agentVersionId: 'ver-evaluator-v1',
    awaitUserInput: false,
    outputMode: 'json',
    outputFields: 'lastScore,weakness',
    fallbackPatch: '{"lastScore":70,"weakness":"default-fallback"}',
  },
];

const DEFAULT_TRANSITIONS: TeamTransitionDraft[] = [
  { fromRoleId: 'hr', field: '', op: 'always', value: '', stateDelta: '写入职级与题库范围', toRoleId: 'interviewer' },
  { fromRoleId: 'interviewer', field: '', op: 'always', value: '', stateDelta: '等待候选人回答后交由测评员', toRoleId: 'evaluator' },
  { fromRoleId: 'evaluator', field: 'lastScore', op: 'lt', value: '60', stateDelta: 'difficulty -1 (范围 1~5)', toRoleId: 'interviewer' },
  { fromRoleId: 'evaluator', field: 'lastScore', op: 'gte', value: '85', stateDelta: 'difficulty +1 (范围 1~5)', toRoleId: 'interviewer' },
  { fromRoleId: 'evaluator', field: '', op: 'always', value: '', stateDelta: '保持当前难度继续追问', toRoleId: 'interviewer' },
];

export function AgentTeamWorkspace() {
  const [roles, setRoles] = useState<TeamRoleDraft[]>(DEFAULT_ROLES);
  const [transitions] = useState<TeamTransitionDraft[]>(DEFAULT_TRANSITIONS);
  const [maxTurns, setMaxTurns] = useState(8);
  const [maxCostCny, setMaxCostCny] = useState(1.5);
  const [initialStateJson, setInitialStateJson] = useState('{"difficulty": 3, "lastScore": null}');

  const [targetAgentId, setTargetAgentId] = useState('');
  const [initialInput, setInitialInput] = useState('候选人简历：10 年前端与 AI Agent 架构经验，熟悉 SSE、Redis 与多租户系统。');
  const [turnMessage, setTurnMessage] = useState('');
  const [sessionIdInput, setSessionIdInput] = useState('');
  const [afterSeq, setAfterSeq] = useState('0');

  const [session, setSession] = useState<TeamSessionSnapshot | null>(null);
  const [events, setEvents] = useState<Array<{ seq: number; type: string; roleLabel?: string; text?: string; error?: string }>>([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const updateRole = (index: number, patch: Partial<TeamRoleDraft>) => {
    setRoles((prev) => prev.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  };

  const buildRuntimeConfigPreview = () => {
    let parsedInitial: Record<string, unknown> = { difficulty: 3, lastScore: null };
    try {
      parsedInitial = JSON.parse(initialStateJson);
    } catch {
      // Keep default preview if user is mid-edit
    }
    return {
      adapter: 'agent-team-v1',
      maxTurns,
      maxStepsPerTurn: 6,
      maxEstimatedCostCny: maxCostCny,
      maxDurationMs: 60000,
      entryRoleId: roles[0]?.id || 'hr',
      initialState: parsedInitial,
      roles: roles.map((r) => ({
        id: r.id,
        label: r.label,
        agentVersionId: r.agentVersionId,
        awaitUserInput: r.awaitUserInput,
        outputMode: r.outputMode,
        ...(r.outputFields.trim() ? { outputFields: r.outputFields.split(',').map((s) => s.trim()).filter(Boolean) } : {}),
        ...(r.fallbackPatch.trim()
          ? (() => {
              try {
                return { fallbackPatch: JSON.parse(r.fallbackPatch) };
              } catch {
                return {};
              }
            })()
          : {}),
      })),
      transitions: transitions.map((t) => ({
        fromRoleId: t.fromRoleId,
        when: t.op === 'always' ? { op: 'always' } : { field: t.field, op: t.op, value: Number.isNaN(Number(t.value)) ? t.value : Number(t.value) },
        toRoleId: t.toRoleId,
      })),
    };
  };

  const handleStartSession = async () => {
    if (!targetAgentId.trim()) {
      setNotice('请先填写已配置 agent-team-v1 的 Agent ID，再发起在线联调。');
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      let initialState: Record<string, unknown> = {};
      try {
        initialState = JSON.parse(initialStateJson);
      } catch {
        throw new Error('初始共享状态 JSON 格式无效');
      }
      const created = (await api('/agent-lab/team-sessions', {
        method: 'POST',
        body: JSON.stringify({
          agentId: targetAgentId.trim(),
          initialInput: initialInput.trim(),
          initialState,
        }),
      })) as TeamSessionSnapshot;
      setSession(created);
      setSessionIdInput(created.id);
      setAfterSeq(String(created.checkpointSeq));
      setNotice(`会话 ${created.id} 已启动，当前状态：${created.status}（检查点 #${created.checkpointSeq}）`);
    } catch (err: any) {
      setNotice(err?.message || '启动多角色会话失败');
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitTurn = async () => {
    const sid = session?.id || sessionIdInput.trim();
    if (!sid || !turnMessage.trim()) return;
    setBusy(true);
    setNotice(null);
    try {
      const updated = (await api(`/agent-lab/team-sessions/${encodeURIComponent(sid)}/turns`, {
        method: 'POST',
        body: JSON.stringify({ message: turnMessage.trim() }),
      })) as TeamSessionSnapshot;
      setSession(updated);
      setTurnMessage('');
      setAfterSeq(String(updated.checkpointSeq));
      setNotice(`已从断点唤醒并推进至第 ${updated.turnCount} 轮，当前状态：${updated.status}`);
    } catch (err: any) {
      setNotice(err?.message || '提交新一轮回答失败');
    } finally {
      setBusy(false);
    }
  };

  const handleRestoreCheckpoint = async () => {
    const sid = sessionIdInput.trim() || session?.id;
    if (!sid) {
      setNotice('请输入需要恢复的 Session ID');
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      const restored = (await api(`/agent-lab/team-sessions/${encodeURIComponent(sid)}`)) as TeamSessionSnapshot;
      setSession(restored);
      setNotice(`已从 PostgreSQL 恢复会话 ${restored.id}（检查点 #${restored.checkpointSeq}，共 ${restored.history.length} 条记录）`);
    } catch (err: any) {
      setNotice(err?.message || '恢复会话检查点失败');
    } finally {
      setBusy(false);
    }
  };

  const handleReplayRedisEvents = async () => {
    const sid = sessionIdInput.trim() || session?.id;
    if (!sid) {
      setNotice('请输入 Session ID 再拉取 Redis 增量事件');
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      const cursor = Math.max(0, Number(afterSeq) || 0);
      const replayed = (await api(
        `/agent-lab/team-sessions/${encodeURIComponent(sid)}/events?afterSeq=${cursor}`,
      )) as Array<{ seq: number; type: string; roleLabel?: string; text?: string; error?: string }>;
      setEvents(replayed);
      setNotice(`已从 Redis 增量补发 ${replayed.length} 条事件（Last-Event-ID > ${cursor}）`);
    } catch (err: any) {
      setNotice(err?.message || '拉取 Redis 增量事件失败');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="team-workspace" aria-label="多角色 Agent Team 状态机编排">
      <div className="team-header-card">
        <div>
          <h3>多角色有状态编排（agent-team-v1）</h3>
          <p>
            用「角色清单 + 共享状态黑板 + 有界动态路由表」替代复杂拖拽画布：支持 HR → 面试官（挂起等待回答）⇄ 测评员动态调难闭环，
            并内置 PostgreSQL 会话级断点与 Redis <code>Last-Event-ID</code> 流式增量续传。
          </p>
        </div>
        <div className="team-badge-row">
          <span className="team-pill is-primary">支持带环闭环</span>
          <span className="team-pill is-ok">L1 Postgres 断点</span>
          <span className="team-pill is-ok">L2 Redis 续传</span>
          <span className="team-pill is-warn">JSON 护栏防雪崩</span>
        </div>
      </div>

      {/* 1. 角色装配卡片 */}
      <div className="team-section-card">
        <div className="team-section-head">
          <h4>1. 角色装配（复用已发布单 Agent 版本）</h4>
          <div className="team-badge-row">
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
              最大轮次 (maxTurns)
              <input
                type="number"
                min={1}
                max={30}
                value={maxTurns}
                onChange={(e) => setMaxTurns(Number(e.target.value) || 8)}
                style={{ width: 64, padding: '4px 6px', borderRadius: 6, border: '1px solid #cbd5e1' }}
              />
            </label>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
              预算上限 (CNY)
              <input
                type="number"
                step="0.1"
                min={0.05}
                max={100}
                value={maxCostCny}
                onChange={(e) => setMaxCostCny(Number(e.target.value) || 1)}
                style={{ width: 72, padding: '4px 6px', borderRadius: 6, border: '1px solid #cbd5e1' }}
              />
            </label>
          </div>
        </div>
        <div className="team-grid">
          {roles.map((role, idx) => (
            <article
              key={role.id}
              className={`team-role-card${session?.currentRoleId === role.id ? ' is-active' : ''}`}
            >
              <div className="team-role-top">
                <strong>{role.label}</strong>
                <span className={`team-pill${role.awaitUserInput ? ' is-primary' : ''}`}>
                  {role.awaitUserInput ? '输出后挂起等回答' : role.outputMode === 'json' ? 'JSON 护栏' : '自动流转'}
                </span>
              </div>
              <label>
                角色 ID
                <input value={role.id} onChange={(e) => updateRole(idx, { id: e.target.value })} />
              </label>
              <label>
                绑定 Agent Version ID
                <input value={role.agentVersionId} onChange={(e) => updateRole(idx, { agentVersionId: e.target.value })} />
              </label>
              <label>
                输出模式
                <select
                  value={role.outputMode}
                  onChange={(e) => updateRole(idx, { outputMode: e.target.value as 'text' | 'json' })}
                >
                  <option value="text">text（SSE 流式直出）</option>
                  <option value="json">json（结构化写状态板 + 降级护栏）</option>
                </select>
              </label>
              {role.outputMode === 'json' && (
                <label>
                  降级兜底补丁 (fallbackPatch)
                  <input value={role.fallbackPatch} onChange={(e) => updateRole(idx, { fallbackPatch: e.target.value })} />
                </label>
              )}
            </article>
          ))}
        </div>
      </div>

      {/* 2. 动态路由规则表 */}
      <div className="team-section-card">
        <div className="team-section-head">
          <h4>2. 有界动态路由规则表（支持带环降难 / 提难）</h4>
          <span className="team-pill">按序匹配，受 maxTurns={maxTurns} 硬围栏保护</span>
        </div>
        <table className="team-rules-table">
          <thead>
            <tr>
              <th>来源角色</th>
              <th>触发条件</th>
              <th>状态板调节</th>
              <th>目标角色</th>
            </tr>
          </thead>
          <tbody>
            {transitions.map((t, i) => (
              <tr key={`${t.fromRoleId}-${t.toRoleId}-${i}`}>
                <td><code>{t.fromRoleId}</code></td>
                <td>{t.op === 'always' ? '默认流转 (always)' : <code>{`${t.field} ${t.op} ${t.value}`}</code>}</td>
                <td>{t.stateDelta}</td>
                <td><code>{t.toRoleId}</code></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* 3. 在线联调与双层断点续传台 */}
      <div className="team-section-card">
        <div className="team-section-head">
          <h4>3. 实时会话联调 & 双层断点恢复台</h4>
          {session && (
            <span className="team-pill is-ok">
              会话 {session.id} · {session.status} · 轮次 {session.turnCount}/{session.maxTurns} · 检查点 #{session.checkpointSeq}
            </span>
          )}
        </div>
        {notice && <p className="agent-feedback" role="status">{notice}</p>}
        <div className="team-console">
          <div className="team-console-panel">
            <label>
              目标 Team Agent ID
              <input
                placeholder="输入已配置 agent-team-v1 的 Agent ID"
                value={targetAgentId}
                onChange={(e) => setTargetAgentId(e.target.value)}
              />
            </label>
            <label>
              初始共享状态板 (Shared State JSON)
              <input value={initialStateJson} onChange={(e) => setInitialStateJson(e.target.value)} />
            </label>
            <label>
              初始输入（如候选人简历摘要）
              <textarea rows={2} value={initialInput} onChange={(e) => setInitialInput(e.target.value)} />
            </label>
            <div className="team-actions-row">
              <button type="button" className="team-btn primary" disabled={busy} onClick={handleStartSession}>
                启动 Team 会话
              </button>
            </div>

            <label>
              唤醒断点：提交候选人新一轮回答
              <textarea
                rows={2}
                placeholder="会话处于 WAITING_INPUT 时，在此输入回答触发测评员打分与动态调难..."
                value={turnMessage}
                onChange={(e) => setTurnMessage(e.target.value)}
              />
            </label>
            <div className="team-actions-row">
              <button type="button" className="team-btn primary" disabled={busy || !turnMessage.trim()} onClick={handleSubmitTurn}>
                提交回答并推进状态机
              </button>
            </div>

            <div className="team-actions-row" style={{ marginTop: 6 }}>
              <input
                style={{ flex: 1, minWidth: 160 }}
                placeholder="输入 Session ID 恢复断点"
                value={sessionIdInput}
                onChange={(e) => setSessionIdInput(e.target.value)}
              />
              <input
                style={{ width: 80 }}
                placeholder="afterSeq"
                value={afterSeq}
                onChange={(e) => setAfterSeq(e.target.value)}
              />
              <button type="button" className="team-btn" disabled={busy} onClick={handleRestoreCheckpoint}>
                Postgres 恢复断点
              </button>
              <button type="button" className="team-btn" disabled={busy} onClick={handleReplayRedisEvents}>
                Redis 增量补帧
              </button>
            </div>
          </div>

          <div className="team-console-panel">
            <strong style={{ fontSize: 13 }}>
              {session ? '实时共享状态板（已同步本地 PostgreSQL）' : 'agent-team-v1 实时配置预览'}
            </strong>
            <pre className="team-state-pre">
              {JSON.stringify(session ? session.state : buildRuntimeConfigPreview(), null, 2)}
            </pre>

            {(session?.history?.length || events.length) > 0 && (
              <div className="team-event-feed">
                {(session?.history || []).map((entry) => (
                  <div key={`h-${entry.seq}`} className="team-event-item">
                    <header>
                      <span>#{entry.seq} · {entry.kind === 'user' ? '候选人' : entry.roleLabel || entry.roleId}</span>
                      {entry.guardrailFallback && <span>护栏降级</span>}
                    </header>
                    <div>{entry.content}</div>
                  </div>
                ))}
                {events.map((ev) => (
                  <div key={`ev-${ev.seq}`} className="team-event-item">
                    <header>
                      <span>Redis Event #{ev.seq} · {ev.type}</span>
                      <span>{ev.roleLabel || ''}</span>
                    </header>
                    <div>{ev.text || ev.error || '状态更新帧'}</div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
