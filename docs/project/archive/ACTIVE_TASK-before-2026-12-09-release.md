# Active task

2026-12-06 — B3 第一项：Interview 会话级版本快照。分支 `feat/b3-interview-session-snapshots`，从已合入的 `df2f93b89172aa437a28176e0b67425dc15c1b0b`（PR #90 squash）开出。新增 `InterviewSessionSnapshot`（`interview_session_snapshots`）与 write-once 绑定，保证新发布只影响新会话、既有会话后续回合与历史读取保持原快照且租户隔离。未做面试蓝图、可靠恢复、报告→训练→复测或 B4–B6。完整 B1/B2/B3 仍未关闭，整包仍 NOT_ACCEPTED。不要自行合并，不要部署，不要写豁免。

证据：../acceptance/INTERVIEW_SESSION_SNAPSHOT_EVIDENCE.md。

2026-12-03 — B2 只做首个只读知识工具。分支 `cursor/b2-knowledge-read-tool-df77`，从已合入的 `986456682b195d58c35134952763f4cdfc2a9e53`（PR #89）开出。`knowledge.read` 从配置运行进入 ToolRunner。记忆绑定、MCP 历史入口和其余工具没有迁。完整 B1 仍未关闭。整包仍 NOT_ACCEPTED。不要合并，不要部署，不要写依赖审计豁免，不要开始 B3–B6。

证据：../acceptance/KNOWLEDGE_READ_TOOL_EVIDENCE.md。上一片信封证据仍在 ../acceptance/RUNTIME_ENVELOPE_APPLICATION_ADAPTER_EVIDENCE.md。

2026-12-02 — 开源 SaaS 第四片：信任与发布门。已随基线 `2f0cea5` / PR #88 合入。实现分支 `cursor/trust-release-gate-efef`。登录隔离、开始请求回执和最终评价重叠派发已有当时的测试；隔离脚本第二次退出码 0。HTTPS 只验证了未接入 Compose 的示例。整包仍 NOT_ACCEPTED。不要把恢复演练写成生产 RPO/RTO。

证据：../acceptance/TRUST_RELEASE_GATE_2026-12-02.md。第三片黄金链在 `86d4a43`。费用对账仍开放，见 TASKS.md。

2026-11-19 — Read-only reconciliation of user-reported nine-CNY Qwen consumption on the prior day.

Evidence: ../acceptance/COST_RECONCILIATION_2026-11-18.md. Nov18 development was session/cache isolation with synthetic/no-network tests; one real portfolio Run is recorded at an engineering estimate0.0010108CNY. Another admission entry lacks billing evidence; direct resume embeddings bypass unified accounting. None of this reconciles nine CNY. User confirmed Bailian/DashScope API billing; model/amount statement and date interval remain requested; no model calls or speculative replay.

The preparation UX checkpoint is locally complete and remains undeployed. Its prior active-task record is archived as preparation-acceptance-2026-11-19.md. Whole product NOT_ACCEPTED. Preserve original services/data/secrets and do not begin a new implementation phase merely to answer this billing question.
