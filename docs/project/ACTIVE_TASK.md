# Active task

2026-12-02 — 开源 SaaS 第二片：对外自托管包装。分支 `cursor/self-host-packaging-2045`，从已合入的 `a83c5ad`（PR #85）开出。范围是 README、CONTRIBUTING、SECURITY、示例环境变量和必要的项目文档。本片通过不等于产品交付，整包仍 NOT_ACCEPTED。不要合并；不要部署。支付、订阅、黄金链、真实模型和依赖豁免都不在本片。

第一片的候选人 `/usage` 与练习配额已在 `a83c5ad` 合入 main。费用对账仍开放，见 TASKS.md。

2026-11-19 — Read-only reconciliation of user-reported nine-CNY Qwen consumption on the prior day.

Evidence: ../acceptance/COST_RECONCILIATION_2026-11-18.md. Nov18 development was session/cache isolation with synthetic/no-network tests; one real portfolio Run is recorded at an engineering estimate0.0010108CNY. Another admission entry lacks billing evidence; direct resume embeddings bypass unified accounting. None of this reconciles nine CNY. User confirmed Bailian/DashScope API billing; model/amount statement and date interval remain requested; no model calls or speculative replay.

The preparation UX checkpoint is locally complete and remains undeployed. Its prior active-task record is archived as preparation-acceptance-2026-11-19.md. Whole product NOT_ACCEPTED. Preserve original services/data/secrets and do not begin a new implementation phase merely to answer this billing question.
