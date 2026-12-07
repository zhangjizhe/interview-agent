import { useEffect, useState } from 'react';
import { api } from './api';
import './agent-team.css';

interface BillingSummary {
  account: {
    planTier: 'FREE' | 'PRO' | 'ENTERPRISE';
    balanceCny: number;
    reservedCny: number;
    monthlyGrantCny: number;
    totalSpentCny: number;
  };
  entitlements: {
    maxConcurrentSessions: number;
    maxTeamRoles: number;
    monthlyGrantCny: number;
    label: string;
  };
  unitEconomics: {
    avgCostPerSessionCny: number;
    estimatedRemainingSessions: number;
    settledSessionsSampled: number;
  };
  recentLedgers: Array<{
    id: string;
    type: 'GRANT' | 'RESERVE' | 'SETTLE' | 'REFUND';
    amountCny: number;
    balanceAfterCny: number;
    note: string | null;
    createdAt: string;
  }>;
}

interface SliPayload {
  checkedAt: string;
  gateway: {
    configuredPrimary: string;
    fallbackProvider: string;
    agentEngine: string;
    appRole?: string;
    distributedCircuitSync?: boolean;
    memoryVectorBackend?: string;
    providers: Record<string, { enabled: boolean; circuitState: string; totalTrips: number }>;
  };
  sli: {
    otelExporterConfigured: boolean;
    sampledSpans: number;
    errorRate: number;
    ttftP50Ms: number | null;
    ttftP95Ms: number | null;
    promptCacheHitRate: number;
    sampledCostCny: number;
  };
}

export function CommercialOpsPanel() {
  const [billing, setBilling] = useState<BillingSummary | null>(null);
  const [sli, setSli] = useState<SliPayload | null>(null);
  const [grantAmount, setGrantAmount] = useState('50');
  const [grantTier, setGrantTier] = useState<'FREE' | 'PRO' | 'ENTERPRISE'>('PRO');
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const loadAll = async () => {
    try {
      const [b, s] = await Promise.all([
        api('/agent-lab/billing/account') as Promise<BillingSummary>,
        api('/agent-lab/observability/sli') as Promise<SliPayload>,
      ]);
      setBilling(b);
      setSli(s);
      if (b?.account?.planTier) setGrantTier(b.account.planTier);
    } catch {
      // Non-blocking cockpit enhancement; gracefully degrade if endpoint unavailable
    }
  };

  useEffect(() => {
    void loadAll();
  }, []);

  const handleGrant = async () => {
    const amountCny = Number(grantAmount);
    if (!Number.isFinite(amountCny) || amountCny <= 0) return;
    setBusy(true);
    setStatusMsg(null);
    try {
      await api('/agent-lab/billing/grant', {
        method: 'POST',
        body: JSON.stringify({
          amountCny,
          planTier: grantTier,
          note: `控制中心发放 ¥${amountCny} (${grantTier})`,
        }),
      });
      await loadAll();
      setStatusMsg(`已成功发放 ¥${amountCny} 并同步租户套餐至 ${grantTier}`);
    } catch (err: any) {
      setStatusMsg(err?.message || '额度发放失败');
    } finally {
      setBusy(false);
    }
  };

  if (!billing && !sli) return null;

  return (
    <section className="team-section-card" aria-label="90分商用架构与计费观测驾驶舱" style={{ marginTop: 18 }}>
      <div className="team-section-head">
        <div>
          <h4 style={{ marginBottom: 4 }}>商用架构驾驶舱（水平扩展 · Credits 账本 · OpenTelemetry SLI）</h4>
          <p style={{ margin: 0, fontSize: 12.5, color: '#64748b' }}>
            统一收敛数据面、跨实例共享熔断、租户预扣/结算账本与实时 GenAI SLI 指标一屏掌控。
          </p>
        </div>
        <div className="team-badge-row">
          <span className="team-pill is-ok">
            向量库: {(sli?.gateway?.memoryVectorBackend || 'qdrant').toUpperCase()}
          </span>
          <span className="team-pill is-primary">
            分布式熔断: {sli?.gateway?.distributedCircuitSync ? 'Redis 已同步' : '本地模式'}
          </span>
          <span className="team-pill">
            进程角色: {sli?.gateway?.appRole || 'all'}
          </span>
        </div>
      </div>

      <div className="ops-kpi-grid">
        <div className="ops-kpi-card">
          <small>租户套餐 & 可用 Credits</small>
          <strong>¥{(billing?.account?.balanceCny ?? 0).toFixed(2)}</strong>
          <span>
            {billing?.entitlements?.label || 'Free'} · 在途预扣 ¥{(billing?.account?.reservedCny ?? 0).toFixed(2)}
          </span>
        </div>
        <div className="ops-kpi-card">
          <small>单位经济模型 (Unit Economics)</small>
          <strong>¥{(billing?.unitEconomics?.avgCostPerSessionCny ?? 0.0703).toFixed(4)} / 场</strong>
          <span>预计可支撑 {billing?.unitEconomics?.estimatedRemainingSessions ?? 0} 场完整面试</span>
        </div>
        <div className="ops-kpi-card">
          <small>OpenTelemetry GenAI TTFT</small>
          <strong>
            {sli?.sli?.ttftP95Ms !== null && sli?.sli?.ttftP95Ms !== undefined
              ? `${sli.sli.ttftP95Ms} ms`
              : '待采样'}
          </strong>
          <span>
            P50: {sli?.sli?.ttftP50Ms ?? '--'}ms · 采样 {sli?.sli?.sampledSpans ?? 0} Spans · 错误率 {sli?.sli?.errorRate ?? 0}%
          </span>
        </div>
        <div className="ops-kpi-card">
          <small>Prompt Cache 命中率 & 主备网关</small>
          <strong>{sli?.sli?.promptCacheHitRate ?? 0}%</strong>
          <span>
            主 {sli?.gateway?.configuredPrimary || 'deepseek'} / 备 {sli?.gateway?.fallbackProvider || 'qwen'} · {sli?.gateway?.agentEngine || 'fast-dual'}
          </span>
        </div>
      </div>

      {statusMsg && <p className="agent-feedback" role="status">{statusMsg}</p>}

      <div className="ops-bottom-grid">
        <div className="ops-sub-box">
          <strong>租户套餐调整与 Credits 发放（写入本地 Postgres 账本）</strong>
          <div className="team-actions-row" style={{ marginTop: 8 }}>
            <select
              aria-label="选择租户套餐档位"
              value={grantTier}
              onChange={(e) => setGrantTier(e.target.value as 'FREE' | 'PRO' | 'ENTERPRISE')}
              style={{ padding: '7px 10px', borderRadius: 8, border: '1px solid #cbd5e1', fontSize: 13 }}
            >
              <option value="FREE">FREE 体验版（并发 2）</option>
              <option value="PRO">PRO 商用版（并发 20）</option>
              <option value="ENTERPRISE">ENTERPRISE 企业版（并发 200）</option>
            </select>
            <input
              aria-label="发放金额 CNY"
              type="number"
              min={1}
              max={10000}
              value={grantAmount}
              onChange={(e) => setGrantAmount(e.target.value)}
              style={{ width: 92, padding: '7px 10px', borderRadius: 8, border: '1px solid #cbd5e1', fontSize: 13 }}
            />
            <button type="button" className="team-btn primary" disabled={busy} onClick={handleGrant}>
              发放 Credits & 同步套餐
            </button>
          </div>
        </div>

        <div className="ops-sub-box">
          <strong>最近不可变账本流水（TenantCreditLedger）</strong>
          <div className="ops-ledger-list">
            {(billing?.recentLedgers || []).length === 0 ? (
              <span style={{ fontSize: 12, color: '#64748b' }}>暂无流水，发放或执行会话后自动记账。</span>
            ) : (
              (billing?.recentLedgers || []).slice(0, 4).map((item) => (
                <div key={item.id} className="ops-ledger-row">
                  <span className={`team-pill${item.type === 'GRANT' || item.type === 'REFUND' ? ' is-ok' : ' is-warn'}`}>
                    {item.type}
                  </span>
                  <span style={{ flex: 1, fontSize: 12 }}>{item.note || item.type}</span>
                  <strong style={{ fontSize: 12 }}>
                    {item.amountCny >= 0 ? `+¥${item.amountCny}` : `-¥${Math.abs(item.amountCny)}`}
                  </strong>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
