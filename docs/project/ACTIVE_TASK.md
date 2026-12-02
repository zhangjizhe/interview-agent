# Active task

2026-12-02 — 开源 SaaS 第三片：候选人黄金链双证据。分支 `cursor/golden-dual-evidence-85c2`，从已合入的 `265302387444fc218d931e24dbc158f3a6c8c77d`（PR #86）开出。只把合成工程链和真实模型质量分开举证。聚焦隔离脚本已退出码 0；本片没有跑真实模型质量。整包仍 NOT_ACCEPTED。不要合并；不要部署；不要写依赖审计豁免。

证据：../acceptance/CANDIDATE_GOLDEN_DUAL_EVIDENCE_2026-12-02.md。第一片用量在 `a83c5ad`，第二片自托管说明在 `2653023`。费用对账仍开放，见 TASKS.md。

2026-11-19 — Read-only reconciliation of user-reported nine-CNY Qwen consumption on the prior day.

Evidence: ../acceptance/COST_RECONCILIATION_2026-11-18.md. Nov18 development was session/cache isolation with synthetic/no-network tests; one real portfolio Run is recorded at an engineering estimate0.0010108CNY. Another admission entry lacks billing evidence; direct resume embeddings bypass unified accounting. None of this reconciles nine CNY. User confirmed Bailian/DashScope API billing; model/amount statement and date interval remain requested; no model calls or speculative replay.

The preparation UX checkpoint is locally complete and remains undeployed. Its prior active-task record is archived as preparation-acceptance-2026-11-19.md. Whole product NOT_ACCEPTED. Preserve original services/data/secrets and do not begin a new implementation phase merely to answer this billing question.
