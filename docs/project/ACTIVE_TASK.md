# Active task

2026-12-02 — 开源 SaaS 第四片：信任与发布门。分支 `cursor/trust-release-gate-efef`，从已合入的 `86d4a43e8a3c2a2ba04a03947da2888a4d165329`（PR #87）开出。登录隔离、开始请求回执和最终评价重叠派发已有本轮测试；隔离脚本第二次退出码 0。HTTPS 只验证了未接入 Compose 的示例。整包仍 NOT_ACCEPTED。不要合并；不要部署；不要写依赖审计豁免；不要把恢复演练写成生产 RPO/RTO。

证据：../acceptance/TRUST_RELEASE_GATE_2026-12-02.md。第三片黄金链在 `86d4a43`。费用对账仍开放，见 TASKS.md。

2026-11-19 — Read-only reconciliation of user-reported nine-CNY Qwen consumption on the prior day.

Evidence: ../acceptance/COST_RECONCILIATION_2026-11-18.md. Nov18 development was session/cache isolation with synthetic/no-network tests; one real portfolio Run is recorded at an engineering estimate0.0010108CNY. Another admission entry lacks billing evidence; direct resume embeddings bypass unified accounting. None of this reconciles nine CNY. User confirmed Bailian/DashScope API billing; model/amount statement and date interval remain requested; no model calls or speculative replay.

The preparation UX checkpoint is locally complete and remains undeployed. Its prior active-task record is archived as preparation-acceptance-2026-11-19.md. Whole product NOT_ACCEPTED. Preserve original services/data/secrets and do not begin a new implementation phase merely to answer this billing question.
