# B3 第一项：Interview 会话级版本快照

2026-12-06。分支 `feat/b3-interview-session-snapshots`，基线 `df2f93b89172aa437a28176e0b67425dc15c1b0b`（PR #90 squash）。

整包仍是 **NOT_ACCEPTED**。完整 B1 与完整 B3 仍未关闭。本片只做 B3 第一项（Interview 会话级版本快照），不是面试蓝图、可靠恢复或正式报告→训练→复测，也不是可商用交付。没有真实模型调用，没有部署。

## 源码已核对

- B1a 注册表、B1b 结果边界、PR #89 回合信封 / 结构化事件 / Interview 应用适配器、PR #90 `knowledge.read` / ToolRunner 仍在基线上，本片没有重做。
- `InterviewLabBridgeService.startTurn` 原先每回合都读取 `ApplicationService.bootstrapInterviewApplication(userId)` 返回的 `agent.currentVersion`，因此会话中途发布新 `AgentVersion` 会导致后续回合切换到新版本。
- `Interview` 模型原先没有会话级 `AgentVersion` 快照持久化表或字段；`RuntimeEnvelope.agentVersionSnapshot` 固定为 `scope: 'turn', persistedSession: false`。

## 本轮改动

- 新增 `InterviewSessionSnapshot`（`interview_session_snapshots`）表及迁移 `apps/api/prisma/migrations/20261206000000_interview_session_snapshots/migration.sql`：按 `interviewId` 唯一绑定一次（write-once），记录 `organizationId`、`applicationId`、`agentId`、`agentVersionId`、`version`、`adapterId`、`systemPrompt` 与 `fingerprints`，并建立与 `interviews` / `applications` / `agents` / `agent_versions` 的复合租户外键 `(..., organizationId)`。
- `InterviewLabBridgeService.bindSessionSnapshot` 在会话首次绑定时（写一次、`P2002` 并发竞争时回读已有快照不覆盖）：若尚无快照，先按 `externalSessionId === interviewId`、`createdAt asc` 查询最早一条 `ApplicationRun` 及其关联 `Run.agentVersionId`；若存在历史运行记录，只要该 `AgentVersion` 行存在且属于同一 `agentId`（即使后续状态已非 `PUBLISHED`），即从该历史版本回填快照；若 `agentVersionId` 缺失或版本行不存在，则明确返回 `ConflictException`，不静默回退到当前版本；仅当不存在历史 `ApplicationRun` 时才绑定当前 `PUBLISHED` 版本。`InterviewLifecycleController.startInterview` 在存在已发布版本时立即绑定快照（`requirePublished: false`），`startTurn` 始终要求已发布快照（`requirePublished: true`）。
- `InterviewLabBridgeService.startTurn` 改为读取并复用会话已绑定的 `InterviewSessionSnapshot`，后续回合即使有新版本发布也继续传入原 `agentVersionId` 与 `systemPrompt`，并在 `RuntimeEnvelope.agentVersionSnapshot` 中标记 `scope: 'session', persistedSession: true`。
- `InterviewLifecycleController.getInterview` 与 `listInterviews` 返回只读安全摘要 `sessionSnapshot`（显式排除 `systemPrompt`），历史记录不被新版本发布覆盖。

## 本轮实际验证

工作目录 `apps/api`。

- `./node_modules/.bin/prisma generate` 通过。
- `./node_modules/.bin/tsc --noEmit` 通过。
- 改动与新增文件 `eslint --max-warnings 0` 通过。
- `./node_modules/.bin/jest` 8 个套件 / 67 项通过：
  - `interview-lab-bridge.service.spec.ts`
  - `runtime-envelope.contract.spec.ts`
  - `application-adapter.spec.ts`
  - `application.service.spec.ts`
  - `agent-runtime.service.spec.ts`
  - `interview.sse.spec.ts`
  - `interview-lifecycle.start.spec.ts`
  - `interview-session-snapshot.spec.ts`（通过真实 NestJS `InterviewLifecycleController` + `InterviewFlowController` HTTP/SSE 入口与 `scopeQuery` 租户隔离内存库，覆盖：新发布不影响已绑定会话、后续回合继续使用已绑定快照、跨租户读写隔离 404、历史记录不被新版本覆盖）。

这些是合成/内存存储回归测试。

## 未跑

- 全量 API Jest、Web / Agent Lab 的 typecheck 与 Vitest。
- 需要隔离 PostgreSQL（`TENANT_TEST_DATABASE_URL`）的数据库迁移与复合外键实库集成测试。
- 隔离 Docker、浏览器黄金链、真实 Provider、部署和公网。

## 仍未关闭（缺口）

- `turnId` 仍为 `null`，`rubric` 指纹仍为 `null`，`Run.status` 仍无独立超时或结果未知枚举。
- 完整 B1 仍未关闭（能力声明仍只有 `message`）；完整 B2 仍未关闭。
- 完整 B3 仍未关闭：面试蓝图、可靠恢复、正式报告→训练→复测均未在本片实现；必需策略加载与 Optional 注入边界仍沿用既有控制器结构。
- 若存量面试在迁移前产生过对话但**没有任何 `ApplicationRun` 记录**，无法从历史记录反推创建时版本，只能绑定当前已发布版本（不能凭空编造历史）。
- 本片通过不等于 B1 或 B3 完成，更不等于整包验收。
