import { useEffect, useState } from 'react';
import { api } from './api';
import {
  extractTeamSessionError,
  requireTeamEventsReceipt,
  requireTeamSessionReceipt,
  type TeamSessionSnapshot,
  type TeamStreamEventItem,
} from './team-session-receipt';
import './agent-team.css';

export { requireTeamSessionReceipt, requireTeamEventsReceipt };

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
  const [transitions, setTransitions] = useState<TeamTransitionDraft[]>(DEFAULT_TRANSITIONS);
  const [maxTurns, setMaxTurns] = useState(8);
  const [maxCostCny, setMaxCostCny] = useState(1.5);
  const [initialStateJson, setInitialStateJson] = useState('{"difficulty": 3, "lastScore": null}');

  const [targetAgentId, setTargetAgentId] = useState('');
  const [initialInput, setInitialInput] = useState('候选人简历：10 年前端与 AI Agent 架构经验，熟悉 SSE、Redis 与多租户系统。');
  const [turnMessage, setTurnMessage] = useState('');
  const [sessionIdInput, setSessionIdInput] = useState(() => {
    try {
      return new URLSearchParams(window.location.search).get('teamSessionId') || '';
    } catch {
      return '';
    }
  });
  const [afterSeq, setAfterSeq] = useState('0');

  const syncTeamSessionUrl = (sid: string) => {
    try {
      const url = new URL(window.location.href);
      if (sid) url.searchParams.set('teamSessionId', sid);
      else url.searchParams.delete('teamSessionId');
      window.history.replaceState(null, '', url.toString());
    } catch {
      // ignore non-browser env
    }
  };

  const [session, setSession] = useState<TeamSessionSnapshot | null>(null);
  const [events, setEvents] = useState<TeamStreamEventItem[]>([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const updateRole = (index: number, patch: Partial<TeamRoleDraft>) => {
    setRoles((prev) => prev.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  };

  const addRole = () => {
    const nextIdx = roles.length + 1;
    setRoles((prev) => [
      ...prev,
      {
        id: `role_${nextIdx}`,
        label: `自定义角色 ${nextIdx}`,
        agentVersionId: `ver-role-${nextIdx}`,
        awaitUserInput: false,
        outputMode: 'text',
        outputFields: '',
        fallbackPatch: '',
      },
    ]);
  };

  const removeRole = (index: number) => {
    if (roles.length <= 1) return;
    setRoles((prev) => prev.filter((_, i) => i !== index));
  };

  const addTransition = () => {
    const first = roles[0]?.id || 'hr';
    const second = roles[1]?.id || first;
    setTransitions((prev) => [
      ...prev,
      { fromRoleId: first, field: 'lastScore', op: 'lt', value: '60', stateDelta: '自定义状态调节', toRoleId: second },
    ]);
  };

  const updateTransition = (index: number, patch: Partial<TeamTransitionDraft>) => {
    setTransitions((prev) => prev.map((t, i) => (i === index ? { ...t, ...patch } : t)));
  };

  const removeTransition = (index: number) => {
    setTransitions((prev) => prev.filter((_, i) => i !== index));
  };

  const copyConfigJson = async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(buildRuntimeConfigPreview(), null, 2));
      setNotice('已复制 agent-team-v1 标准 JSON 配置到剪贴板');
    } catch {
      setNotice('请从右侧配置预览框手动复制 JSON');
    }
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
      const raw = await api('/agent-lab/team-sessions', {
        method: 'POST',
        body: JSON.stringify({
          agentId: targetAgentId.trim(),
          initialInput: initialInput.trim(),
          initialState,
        }),
      });
      const created = requireTeamSessionReceipt(raw);
      setSession(created);
      setSessionIdInput(created.id);
      syncTeamSessionUrl(created.id);
      setAfterSeq(String(created.checkpointSeq));
      if (created.status === 'FAILED') {
        const errDetail = extractTeamSessionError(created);
        setNotice(
          `会话 ${created.id} 执行失败（FAILED，检查点 #${created.checkpointSeq}）${errDetail ? `：${errDetail}` : ''}。请使用 Restore 恢复检查点查看状态，或按状态重试 turn。`,
        );
      } else {
        setNotice(`会话 ${created.id} 已启动，当前状态：${created.status}（检查点 #${created.checkpointSeq}）`);
      }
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
      const raw = await api(`/agent-lab/team-sessions/${encodeURIComponent(sid)}/turns`, {
        method: 'POST',
        body: JSON.stringify({ message: turnMessage.trim() }),
      });
      const updated = requireTeamSessionReceipt(raw, { expectedId: sid, requireTurnCount: true });
      setSession(updated);
      setAfterSeq(String(updated.checkpointSeq));
      if (updated.status === 'FAILED') {
        const errDetail = extractTeamSessionError(updated);
        setNotice(
          `第 ${updated.turnCount ?? 0} 轮执行失败（FAILED，检查点 #${updated.checkpointSeq}）${errDetail ? `：${errDetail}` : ''}。请使用 Restore 恢复检查点或按状态重试 turn。`,
        );
      } else {
        setTurnMessage('');
        setNotice(`已从断点唤醒并推进至第 ${updated.turnCount} 轮，当前状态：${updated.status}`);
      }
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
      const raw = await api(`/agent-lab/team-sessions/${encodeURIComponent(sid)}`);
      const restored = requireTeamSessionReceipt(raw, { expectedId: sid });
      setSession(restored);
      setSessionIdInput(restored.id);
      syncTeamSessionUrl(restored.id);
      setAfterSeq(String(restored.checkpointSeq));
      if (restored.status === 'FAILED') {
        const errDetail = extractTeamSessionError(restored);
        setNotice(
          `会话 ${restored.id} 处于失败态（FAILED，检查点 #${restored.checkpointSeq}）${errDetail ? `：${errDetail}` : ''}。请使用 Restore 核对检查点或按状态重试 turn。`,
        );
      } else {
        const historyCount = Array.isArray(restored.history) ? restored.history.length : 0;
        setNotice(`已从 PostgreSQL 恢复会话 ${restored.id}（检查点 #${restored.checkpointSeq}，共 ${historyCount} 条记录）`);
      }
    } catch (err: any) {
      setNotice(err?.message || '恢复会话检查点失败');
    } finally {
      setBusy(false);
    }
  };

  // F5 刷新自动恢复：若 URL 查询参数带有 teamSessionId，挂载时自动拉取 PG 检查点快照恢复现场
  useEffect(() => {
    let urlSid = '';
    try {
      urlSid = new URLSearchParams(window.location.search).get('teamSessionId')?.trim() || '';
    } catch {
      urlSid = '';
    }
    if (!urlSid) {
      return () => {
        syncTeamSessionUrl('');
      };
    }
    let cancelled = false;
    (async () => {
      try {
        const raw = await api(`/agent-lab/team-sessions/${encodeURIComponent(urlSid)}`);
        if (cancelled) return;
        const restored = requireTeamSessionReceipt(raw, { expectedId: urlSid });
        setSession(restored);
        setSessionIdInput(restored.id);
        setAfterSeq(String(restored.checkpointSeq));
        const historyCount = Array.isArray(restored.history) ? restored.history.length : 0;
        setNotice(`已自动恢复刷新前会话 ${restored.id}（检查点 #${restored.checkpointSeq}，共 ${historyCount} 条记录）`);
      } catch {
        // URL 中的历史 sessionId 若已无权或不存在，保留输入框由用户手动处理
      }
    })();
    return () => {
      cancelled = true;
      syncTeamSessionUrl('');
    };
  }, []);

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
      const raw = await api(
        `/agent-lab/team-sessions/${encodeURIComponent(sid)}/events?afterSeq=${cursor}`,
      );
      const replayed = requireTeamEventsReceipt(raw);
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

      {/* 实时状态流转管道图 */}
      <div className="team-pipeline-strip" aria-label="多角色状态流转图">
        {roles.map((r, idx) => (
          <div key={`pipe-${r.id}-${idx}`} style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>
            <div className={`team-pipeline-node${session?.currentRoleId === r.id ? ' is-active' : ''}`}>
              <strong>{r.label}</strong>
              <small>
                {r.id} · {r.awaitUserInput ? '挂起等回答' : r.outputMode === 'json' ? 'JSON 写状态' : '流式直出'}
              </small>
            </div>
            {idx < roles.length - 1 && <span className="team-pipeline-arrow">→</span>}
          </div>
        ))}
        <span className="team-pipeline-arrow">↺</span>
        <span className="team-pill is-primary">
          当前难度: Lv.{String(session?.state?.difficulty ?? 3)}
        </span>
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
            <button type="button" className="team-btn" onClick={addRole}>+ 新增角色</button>
            <button type="button" className="team-btn" onClick={copyConfigJson}>复制 JSON 配置</button>
          </div>
        </div>
        <div className="team-grid">
          {roles.map((role, idx) => (
            <article
              key={`${role.id}-${idx}`}
              className={`team-role-card${session?.currentRoleId === role.id ? ' is-active' : ''}`}
            >
              <div className="team-role-top">
                <strong>{role.label}</strong>
                <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  <span className={`team-pill${role.awaitUserInput ? ' is-primary' : ''}`}>
                    {role.awaitUserInput ? '输出后挂起等回答' : role.outputMode === 'json' ? 'JSON 护栏' : '自动流转'}
                  </span>
                  {roles.length > 1 && (
                    <button
                      type="button"
                      className="team-btn"
                      style={{ padding: '2px 8px', fontSize: 11 }}
                      onClick={() => removeRole(idx)}
                    >
                      删除
                    </button>
                  )}
                </div>
              </div>
              <label>
                角色名称
                <input value={role.label} onChange={(e) => updateRole(idx, { label: e.target.value })} />
              </label>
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
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, flexDirection: 'row' }}>
                <input
                  type="checkbox"
                  checked={role.awaitUserInput}
                  onChange={(e) => updateRole(idx, { awaitUserInput: e.target.checked })}
                  style={{ width: 'auto' }}
                />
                <span>输出后挂起等待候选人输入（Checkpoint）</span>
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
          <div className="team-badge-row">
            <span className="team-pill">按序匹配，受 maxTurns={maxTurns} 硬围栏保护</span>
            <button type="button" className="team-btn" onClick={addTransition}>+ 新增路由规则</button>
          </div>
        </div>
        <table className="team-rules-table">
          <thead>
            <tr>
              <th>来源角色</th>
              <th>条件字段 & 运算</th>
              <th>阈值</th>
              <th>状态板调节</th>
              <th>目标角色</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            {transitions.map((t, i) => (
              <tr key={`${t.fromRoleId}-${t.toRoleId}-${i}`}>
                <td>
                  <select
                    value={t.fromRoleId}
                    onChange={(e) => updateTransition(i, { fromRoleId: e.target.value })}
                    style={{ padding: '4px 6px', borderRadius: 6, border: '1px solid #cbd5e1' }}
                  >
                    {roles.map((r) => <option key={r.id} value={r.id}>{r.id}</option>)}
                  </select>
                </td>
                <td>
                  <div style={{ display: 'flex', gap: 4 }}>
                    <input
                      value={t.field}
                      placeholder="字段(可空)"
                      onChange={(e) => updateTransition(i, { field: e.target.value })}
                      style={{ width: 92, padding: '4px 6px', borderRadius: 6, border: '1px solid #cbd5e1' }}
                    />
                    <select
                      value={t.op}
                      onChange={(e) => updateTransition(i, { op: e.target.value as TeamTransitionDraft['op'] })}
                      style={{ padding: '4px 6px', borderRadius: 6, border: '1px solid #cbd5e1' }}
                    >
                      <option value="always">always</option>
                      <option value="lt">lt (&lt;)</option>
                      <option value="lte">lte (&lt;=)</option>
                      <option value="gt">gt (&gt;)</option>
                      <option value="gte">gte (&gt;=)</option>
                      <option value="eq">eq (=)</option>
                      <option value="contains">contains</option>
                    </select>
                  </div>
                </td>
                <td>
                  <input
                    value={t.value}
                    disabled={t.op === 'always'}
                    placeholder="--"
                    onChange={(e) => updateTransition(i, { value: e.target.value })}
                    style={{ width: 64, padding: '4px 6px', borderRadius: 6, border: '1px solid #cbd5e1' }}
                  />
                </td>
                <td>{t.stateDelta}</td>
                <td>
                  <select
                    value={t.toRoleId}
                    onChange={(e) => updateTransition(i, { toRoleId: e.target.value })}
                    style={{ padding: '4px 6px', borderRadius: 6, border: '1px solid #cbd5e1' }}
                  >
                    {roles.map((r) => <option key={r.id} value={r.id}>{r.id}</option>)}
                    <option value="__END__">__END__ (结束会话)</option>
                  </select>
                </td>
                <td>
                  <button type="button" className="team-btn" style={{ padding: '3px 8px', fontSize: 11 }} onClick={() => removeTransition(i)}>
                    移除
                  </button>
                </td>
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
            <span className={`team-pill ${session.status === 'FAILED' ? 'is-warn' : 'is-ok'}`}>
              会话 {session.id} · {session.status} · 轮次 {session.turnCount ?? 0}/{session.maxTurns ?? '-'} · 检查点 #{session.checkpointSeq}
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
              {JSON.stringify(session ? (session.state ?? {}) : buildRuntimeConfigPreview(), null, 2)}
            </pre>

            {((Array.isArray(session?.history) ? session.history.length : 0) + events.length) > 0 && (
              <div className="team-event-feed">
                {(Array.isArray(session?.history) ? session.history : []).map((entry) => (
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
