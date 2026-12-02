# Tasks

Current focused phase: open-source SaaS slice 1, candidate usage summary and server-enforced practice quota, on `cursor/usage-quota-slice-c25b`. Overall product remains NOT_ACCEPTED and is not delivered. Preparation checkpoint: ../acceptance/PREPARATION_PRODUCT_DESIGN_ACCEPTANCE.md.

## Open prioritized work

- P0 第一片（2026-12-02，`cursor/usage-quota-slice-c25b`，未合并）：登录用户可打开 `/usage`，数字来自本人 UsageLedger / SessionCost / 成功 EvaluationRun。`POST /api/interview/start` 超限返回 429，带剩余额度和北京时间重置时间。未知费用不是 0。本机 lint、typecheck、相关 Jest 40 项和 Web Vitest 478 项已跑过。隔离浏览器门、全量 API Jest、真实模型和部署未跑。支付、订阅、黄金链和商用验收仍未做。

- P1 候选人练习界面已有一轮视觉收口（2026-12-02，`cursor/practice-ui-polish-11ba`）：首页 / 练习 / 记录 / 训练 / 评价 / 作答房间共用工作室样式。Web 472 项测试与类型检查通过。同一分支把挡住生产审计的 `cross-spawn` 7.0.6、`react-router` 7.18.4、`ws` 5.2.5 升到官方补丁 7.1.2 / 7.18.5 / 5.2.8，未写豁免。开发依赖 `jsdom` 的 `ws` 8.21.0 仍低于 GHSA-37g9-w4hg-h9qr 的 8.23.0，不在生产审计范围内。这不是商业设计放行；路由状态、键盘、长文本、真机和真实旅程仍未验收。

- P1 Reconcile reported nine-CNY / Kimi K3 consumption with Bailian/DashScope & Qwen platform API billing; exact date/model/amount & ApiKeyID statement remains missing. Local Nov18 records do not explain it; preserve unknown costs. Source-level direct embedding bypasses in `ResumeRAGService`, `KnowledgeBaseService`, and `MilvusLongTermMemory` were unified into `LlmGatewayService` on `feat/security-circuit-breaker-95` (`81ea23b`, undeployed); Node 20+ CI and container rollout remain pending. See ../acceptance/COST_RECONCILIATION_2026-11-18.md.

- P1 Expand the commercial product/design inventory into route/state evidence for Interview, Lab and portfolio; reconcile old UI inventory. All declared critical journeys, visual/focus/keyboard/long/error states and required desktop/physical-device matrix must pass before delivery. Current design verdict remains NOT_ACCEPTED.

- P1 Real owned preparation→question/answer→report/evidence→training/retest acceptance, model usage receipts and quality evaluation. Current account reads a resume but still needs a job; do not manufacture real evidence from fixtures.
- P1 Resolve exact current security CI/dependency audit in an independent scope, then push/PR/merge only under the agreed gate. Last recorded CI43812962156 failed; not refreshed here.
- P1 Historical resume/account/storage provenance; preserve existing rows and volumes. Earlier9-row aggregate under other scope remains unreconciled; current own resume read is now nonempty, not a data migration proof.
- P1 Complete session isolation acceptance against the real server and release configuration. Candidate cache/snapshot/tab repair passed75 related tests and final-bundle synthetic two-tab verification; not deployed. Verify storage denial, old-bundle refresh/relogin/rollback and actual two-user backend behavior before closing this gate.
- P1 Server idempotency/receipts for unknown start/report/upload/job outcomes. (Update 2026-11-23 `c6b1dcc` & 2026-11-24 on `feat/security-circuit-breaker-95`: backend atomic empty-room deletion on `DELETE /api/interview/:interviewId` and tenant/user-isolated `Idempotency-Key` protection on `POST /api/interview/start` are implemented & verified; remaining report/upload/job server idempotency receipts stay open.) Preparation now validates receipts and holds ambiguous job/upload outcomes for explicit read reconciliation; those client protections do not replace server contracts.
- P1 Normal-session Lab ownership/grants, configured agents, evaluation report and Trace/lifecycle real data acceptance. This phase checked only Lab root availability.
- P1 New-Mac/domain/HTTPS restricted deployment, safe backup/restore, access boundaries and restart verification. No public deployment acceptance.
- P2 Complete resume archive/version selection/original files; candidate personal knowledge file/URL RAG with isolation and source/evaluation contracts. Current resume page exposes only existing bounded summary storage.
- P2 Interview finish/exit UX and native alerts; report start/unknown-result flow across all entry points; lifecycle receipt consistency. No semantic cancellation/refund claims.
- P2 Candidate skills/progress UI and comparable assessment/training improvement evidence; no invented score or efficacy.
- P2 Physical Android/iPhone WeChat/mobile Chrome, OS keyboard and accessibility assistive-technology checks.

Older open discoveries and chronology are retained without reclassifying them as done in archive/context-before-ux-audit-2026-11-18/TASKS.md. Use its task-specific pointers when resuming older work.
