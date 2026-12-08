# B2 首个只读知识工具

2026-12-03。分支 `cursor/b2-knowledge-read-tool-df77`，从已合入的 `986456682b195d58c35134952763f4cdfc2a9e53`（PR #89）开出。实现提交 `25de4a7e7aeae679e0058102aed457fb564c7efe`。

整包仍是 **NOT_ACCEPTED**。完整 B1 仍未关闭。本片不是 B2 关闭，也不是可商用交付。没有真实模型，没有部署。

## 源码已核对

- B1a 注册表、B1b 结果边界、PR #89 的回合信封、结构化事件和 Interview 应用适配器都还在基线上。本片没有重做。
- 配置运行原先允许显式资料集合绑定，但 `ConfiguredRuntimeService` 直接调用 `DataGovernanceService.contextForVersion`，并写 `data.read`。`ToolRunner` 没有参与。
- 非空 `toolBindings` 和 `memoryBindings` 仍被 `validateConfiguredVersion` 拒绝。
- `apps/api/src/agents/multi-agent/nodes/executor.ts` 仍对 `query_knowledge_bank` 等动作直接调用 `McpRegistry.get(...).execute(...)`。本片没有改这条路径，也没有改 `knowledge_bank`、搜索、GitHub 或 Notion。

## 本轮改动

- 只增加一个只读工具 `knowledge.read`。配置运行在版本绑定了资料集合时，从 `ConfiguredRuntimeService.execute` 进入 `ToolRunner`。没有绑定就不调用。
- 工具执行前经过调用预算、进程内禁用检查和审批。审批只接受本次服务端拼出的版本、用户、工作区、查询和父运行；多出来的字段会被拒绝。通过后才读取。
- 读取结果带资料引用：集合、记录、版本、修订和内容哈希。Trace 里的 `tool.result` 只保存这份回执。模型提示仍能看到资料正文，正文不写入 Trace。
- 单 Agent 有资料绑定时，运行预算是 1 次工具调用。工作流父运行仍是 0，由绑定了资料的子运行各自允许 1 次。没有数值预算，或预算小于 1，会在读取前拒绝。
- 权限失败仍是 404，并且不会调用模型。禁用、预算耗尽、工具未接入和执行失败是 409。取消在模型调用前停下。
- 没有新表，没有新的 UsageLedger 类型，没有给这次读取定价。审批行仍使用原有 `tool_approvals`。记忆绑定没有打开。

## 本轮实际验证

工作目录 `apps/api`。

- `pnpm exec tsc --noEmit` 通过。
- 改动过的 API 文件 `eslint --max-warnings 0` 通过。
- `pnpm exec jest` 跑了 8 个套件 / 104 项，通过。文件是 `data-governance.runtime.spec.ts`、`knowledge-read.tool.spec.ts`、`tool-runner.service.spec.ts`、`run-budget.service.spec.ts`、`configured-runtime.spec.ts`、`agent-runtime.service.spec.ts`、`runtime-adapter.registry.spec.ts`、`runtime-envelope.contract.spec.ts`。

这些是合成单测。覆盖了配置运行这条真实服务入口上的 Trace、审批调用、预算拒绝、权限失败、禁用后的下一次调用、取消和读取失败。模型没有被放行。

## 未跑

- 全量 API Jest、Web / Agent Lab 的 typecheck 与 Vitest。
- `data-governance.database.integration.spec.ts` 和 HTTP 套件。它们需要 `TENANT_TEST_DATABASE_URL` 指向隔离库。本轮没有这个库，所以套件会跳过。因此没有在 PostgreSQL 里读回 `tool_approvals` 行。
- `apps/web/e2e/lab-data-governance-evidence.mjs` 已改成检查 `tool.result` 回执。浏览器脚本没有跑。
- 隔离 Docker、真实 Provider、远端 CI、部署和公网。

## 仍未关闭

- 完整 B1：能力声明仍只有 `message`。`turnId` 仍是 null。没有会话级持久快照。Run 状态没有独立的超时或结果未知枚举。
- B2 没有关闭。记忆绑定仍拒绝。`executor.ts` 的 MCP 工具仍可绕过 ToolRunner。面试题库 `knowledge_bank` 没有迁移。
- 禁用开关是进程内的，调用时检查。没有管理接口，换一个进程不会跟着变。
- UsageLedger 仍只有 `LLM_CALL` 和 `INTERVIEW_START`。这次读取没有费用，也不记成 0。
- 本片通过不等于产品交付，也不等于已经领先。
