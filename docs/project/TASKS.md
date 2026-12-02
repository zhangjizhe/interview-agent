# Tasks

Current focused phase: B1 remaining contract, turn-scoped runtime envelope, structured events, and the Interview application adapter, on `cursor/b1-runtime-envelope-f56e`, from merged `2f0cea5d76d884951c92dd654423f871f5ec7b7f`. Full B1 is not closed. Overall product remains NOT_ACCEPTED and is not delivered. Preparation checkpoint: ../acceptance/PREPARATION_PRODUCT_DESIGN_ACCEPTANCE.md.

## Open prioritized work

- P0 B1 剩余合同（2026-12-02，`cursor/b1-runtime-envelope-f56e`，未合并）：回合级运行信封、结构化事件，以及 Interview 的 ApplicationAdapter。未知应用适配器会拒绝。旧练习链方法签名没改。能力仍只有 message，会话级持久快照没做。API 相关 Jest 12 套件 / 171 项、API typecheck 和 API ESLint 已跑。全量 Jest、浏览器、真实模型和部署没跑。见 ../acceptance/RUNTIME_ENVELOPE_APPLICATION_ADAPTER_EVIDENCE.md。不要把本片写成 B1 通过，不要接着做 B2。

- P0 第四片（2026-12-02，已合入 `2f0cea5d76d884951c92dd654423f871f5ec7b7f` / PR #88）：真实登录烟测补了两个合成用户的练习会话隔离；开始请求有数据库回执；最终评价重叠不再二次派模型。隔离脚本第二次退出码 0，含 PostgreSQL 与向量恢复。HTTPS 只有未接入 Compose 的示例和本机临时证书检查。不带键的开始、上传、导入、岗位重复创建和预览报告仍开放。没有部署。见 ../acceptance/TRUST_RELEASE_GATE_2026-12-02.md。

- P0 第三片（2026-12-02，已合入 `86d4a43e8a3c2a2ba04a03947da2888a4d165329` / PR #87）：合成工程链与真实模型质量分开记录。聚焦隔离脚本当时退出码 0。本片没有跑真实模型质量。见 ../acceptance/CANDIDATE_GOLDEN_DUAL_EVIDENCE_2026-12-02.md。

- P0 第二片（2026-12-02，已合入 `265302387444fc218d931e24dbc158f3a6c8c77d` / PR #86）：README、CONTRIBUTING、SECURITY 与 `.env.example` 按当前代码说明本机 Compose。当时没有启动容器。支付、订阅和商用验收仍未做。

- P0 第一片（2026-12-02，已合入 `a83c5ad` / PR #85）：登录用户可打开 `/usage`，数字来自本人 UsageLedger / SessionCost / 成功 EvaluationRun。`POST /api/interview/start` 超限返回 429，带剩余额度和北京时间重置时间。未知费用不是 0。合入前的本机 lint、typecheck、相关 Jest 和 Web Vitest 记录见 CURRENT_STATE。隔离浏览器门、全量 API Jest、真实模型和部署当时未跑。支付、订阅和商用验收仍未做。合成黄金链见第三片，真实模型仍未跑。

- P1 候选人练习界面已有一轮视觉收口（2026-12-02，`cursor/practice-ui-polish-11ba`）：首页 / 练习 / 记录 / 训练 / 评价 / 作答房间共用工作室样式。Web 472 项测试与类型检查通过。同一分支把挡住生产审计的 `cross-spawn` 7.0.6、`react-router` 7.18.4、`ws` 5.2.5 升到官方补丁 7.1.2 / 7.18.5 / 5.2.8，未写豁免。开发依赖 `jsdom` 的 `ws` 8.21.0 仍低于 GHSA-37g9-w4hg-h9qr 的 8.23.0，不在生产审计范围内。这不是商业设计放行；路由状态、键盘、长文本、真机和真实旅程仍未验收。

- P1 Reconcile reported nine-CNY / Kimi K3 consumption with Bailian/DashScope & Qwen platform API billing; exact date/model/amount & ApiKeyID statement remains missing. Local Nov18 records do not explain it; preserve unknown costs. Source-level direct embedding bypasses in `ResumeRAGService`, `KnowledgeBaseService`, and `MilvusLongTermMemory` were unified into `LlmGatewayService` on `feat/security-circuit-breaker-95` (`81ea23b`, undeployed); Node 20+ CI and container rollout remain pending. See ../acceptance/COST_RECONCILIATION_2026-11-18.md.

- P1 Expand the commercial product/design inventory into route/state evidence for Interview, Lab and portfolio; reconcile old UI inventory. All declared critical journeys, visual/focus/keyboard/long/error states and required desktop/physical-device matrix must pass before delivery. Current design verdict remains NOT_ACCEPTED.

- P1 Real owned preparation→question/answer→report/evidence→training/retest acceptance, model usage receipts and quality evaluation. Current account reads a resume but still needs a job; do not manufacture real evidence from fixtures.
- P1 Resolve exact current security CI/dependency audit in an independent scope, then push/PR/merge only under the agreed gate. Last recorded CI43812962156 failed; not refreshed here.
- P1 Historical resume/account/storage provenance; preserve existing rows and volumes. Earlier9-row aggregate under other scope remains unreconciled; current own resume read is now nonempty, not a data migration proof.
- P1 Complete session isolation acceptance against the real server and release configuration. 2026-12-02 slice 4 ran two real fixture logins through the existing built-API smoke: each user cannot list, read, end, delete, or answer the other's synthetic practice session, and usage ignores a query user id. The synthetic rows were deleted afterward. Candidate cache/snapshot/tab repair, storage denial, old-bundle refresh/relogin/rollback, and a deployed two-user check remain open. See ../acceptance/TRUST_RELEASE_GATE_2026-12-02.md.
- P1 Server idempotency/receipts for unknown start/report/upload/job outcomes. Slice 4 stores the practice-start key on the interview row and the three candidate start calls send it; a repeat does not create a second `INTERVIEW_START`. The unresolved receipt stays in that account's localStorage after the tab closes. Another browser or a request without the key still creates a new interview. Final evaluation no longer dispatches a second model call while a run is already in flight. Starts without a key, resume upload, question import, repeated target-job create, and preview `generate-report` stay open. A failed final report is not auto-retried.
- P1 Normal-session Lab ownership/grants, configured agents, evaluation report and Trace/lifecycle real data acceptance. This phase checked only Lab root availability.
- P1 New-Mac/domain/HTTPS restricted deployment, safe backup/restore, access boundaries and restart verification. Slice 4 re-ran the existing isolated dump/restore drill to exit 0 and added an unwired TLS example plus a local certificate check. That is not a public deployment, not production RPO/RTO, and not HTTPS for `interview.zhezone.cn`. No public deployment acceptance.
- P2 Complete resume archive/version selection/original files; candidate personal knowledge file/URL RAG with isolation and source/evaluation contracts. Current resume page exposes only existing bounded summary storage.
- P2 Interview finish/exit UX and native alerts; report start/unknown-result flow across all entry points; lifecycle receipt consistency. No semantic cancellation/refund claims.
- P2 Candidate skills/progress UI and comparable assessment/training improvement evidence; no invented score or efficacy.
- P2 Physical Android/iPhone WeChat/mobile Chrome, OS keyboard and accessibility assistive-technology checks.

Older open discoveries and chronology are retained without reclassifying them as done in archive/context-before-ux-audit-2026-11-18/TASKS.md. Use its task-specific pointers when resuming older work.
