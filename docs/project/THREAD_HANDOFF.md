# Thread handoff

2026-12-02（分支 `cursor/practice-ui-polish-11ba`）：Product verification run 46813802059 失败。安全门是未复核的 `cross-spawn@7.0.6`、`react-router@7.18.4`、`ws@5.2.5`，锁文件未改，不要写入豁免。Lab 浏览器失败是挂起请求与 React 提交之间的竞态，已在 `lab-builder-run-context-evidence.mjs` 等待选择框禁用后再断言。完成候选人练习界面第一轮视觉收口。改动文件：`apps/web/index.html`、`App.tsx`、`candidate-workflow.css`、`ChatBubble.tsx`、`HomePage.tsx`、`InterviewPage.tsx`、`ReportPage.tsx`、`TrainingPage.tsx`。Web Vitest 472/472、`tsc --noEmit`、改动文件 ESLint 通过。合成数据截图在界面预览中，不代表真实会话。未部署，未改 API / 数据库 / 密钥。整包仍 NOT_ACCEPTED。下一步若继续打磨，优先看窄屏作答房间在真实历史很长时的滚动，以及准备页与练习页在同一账号下的并排一致性；不要借视觉改动声明准备度或训练效果。

2026-11-24（分支 `feat/security-circuit-breaker-95`）：已完成多 Agent 网关缺陷修复（`LlmGatewayChatModel` 保留纯对象 `role`、`LlmGatewayService` 400/422 不触发全局熔断、`MultiAgentService` 移除 `executor` 流式白名单防重复拼接）、`POST /api/interview/start` 租户隔离 `Idempotency-Key` 幂等加固、个人站 16 篇薄弱工程文章深度重写并发布至本机 `127.0.0.1:8787`，以及隔离 Docker + Playwright + 备份恢复演练全绿（Built API 136/136、presentation-store 45/45、golden API/browser、Lab/Auth/Policy 全部子套件、Redis 容错与 PG/Milvus/Qdrant 恢复）。**整包产品仍保持 NOT_ACCEPTED**（真实 Provider 评测、真机设备与公网部署待办）。

2026-11-19新增费用问题：只读核对用户报告的昨日9元，仍UNRECONCILED。Nov18有1条portfolio-evidence-guide/qwen-plus完成记录，估算0.0010108CNY；另1条LLM_CALL准入缺费用证据，不能等同已计费调用。私有账本Nov16后未更新，4项历史未知保留。当前源码及运行编译件均确认简历embedding直接调用text-embedding-v3，绕过统一账本；这不是9元归因证据。用户已确认百炼/DashScope API消费账单，已追问模型/金额/日期；无新模型调用/重跑/重启。见../acceptance/COST_RECONCILIATION_2026-11-18.md；先回答/对账，不自动扩大为实现任务。

2026-11-19: preparation workflow checkpoint completed locally. Whole product NOT_ACCEPTED; user requires product/design/device acceptance before delivery. Main evidence: ../acceptance/PREPARATION_PRODUCT_DESIGN_ACCEPTANCE.md. Commercial gate remains binding.

## Resume precisely

- agent-lab base7405555946f2f68c921915a8fee03184e702f04b + extensive prior WIP. Never stage all, credentials, private receipts or machine paths. No commit/push/merge.
- Final preparation candidate11ae77053423668cd2541aa24dd9496e948212c18e209add1121318f6b401b27 only isolated. Live5173 still95fbbf3f… with interview-web-rollback-journey-nov18. No backend/volume/permission/secret change.
- Source: JobsPage validates returned job identity/state and scopes ambiguous-operation markers to account.20-second wait is not server cancellation; refresh only reads. GET+ack unlock; modal can show returned records without discarding draft. Valid receipt updates cache immediately then background verifies; save/activate/recovery focus fixed.
- ResumesPage validates rows, waits for job reference before upload, distinguishes file/pending/unknown text, adjacent focusable feedback, read+ack recovery, and handles marker-quota failure before POST. Existing upload/parse/storage/model contract remains unchanged and unaccepted for real quality. WorkflowDialog includes textarea/summary/focusables; preparation styles refine readability and tablet/landscape controls.
- Red: nine original defect cases failed. Browser found save-focus loss; filtered negative regression failed, then repaired. Final45/45 across five files, correct-package types/lint/build/diff passed. Tests preserve receipt/no-repeat/persistence assertions; asynchronous waits now follow actual query notifications.
- Browser normal flows and27 layout probes used bundlead593a819…; final bundle adds quota preflight and in-modal recovery list, verified by final tests/build and final-bundle recovery portrait/landscape. Do not claim all old probes freshly rerun on the final hash. Final mobile proof is from final bundle.
- All browser data/API responses/file uploads were synthetic on loopback5191. No real NestJS/model/PG/Milvus/provider test. Final recovery service counter1 write/0 uploads/2 reads. Both servers stopped; synthetic storage cleared, tabs closed, viewport reset. Normal user sessions/data untouched.
- Previous session-cache snapshot candidate still undeployed (SESSION_CACHE_ISOLATION.md). Real two-user/server/mixed-version acceptance remains open. Browser credentials remain existing local persistence, not encrypted by the snapshot change.
- Physical devices/native keyboards, other engines/full accessibility, whole-site design, actual golden journey/report quality, server idempotency/history/full resume-RAG and release/recovery remain open in TASKS.md. Earlier simulator timeout is not new device evidence; do not replay unchanged failed tests blindly.
- Latest remoteCI not refreshed; last recorded security audit failure still unresolved. New source has no exact greenCI/reviewed release SHA. This is a verification checkpoint, not GitHub or product delivery. Wait for user's continuation before the next phase.

Earlier context archived in archive/context-before-preparation-acceptance-2026-11-19/; preserve its limits when using historical results.
