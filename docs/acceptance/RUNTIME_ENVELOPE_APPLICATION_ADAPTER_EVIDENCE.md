# B1 运行信封、结构化事件与 Interview 应用适配器

2026-12-02。分支 `cursor/b1-runtime-envelope-f56e`，从已合入的 `2f0cea5d76d884951c92dd654423f871f5ec7b7f`（PR #88）开出。

整包仍是 **NOT_ACCEPTED**。本片不是完整 B1，不是 B2–B5，也不是可商用交付。没有真实模型调用，没有部署。

## 源码已核对

- B1a 仍在 `RuntimeAdapterRegistry` / `createBuiltinRuntimeAdapters`。`AgentRuntimeService.runAgent` 对 `interview-multi-agent`、`single-agent-v1`、`finite-workflow-v1` 走 resolve → prepare → execute。未知适配器在创建 Run 之前拒绝。证据仍是 `RUNTIME_ADAPTER_REGISTRY_EVIDENCE.md`。本片没有重做注册表。
- B1b 仍是 `normalizeRuntimeOutput` / `runtimeFailureEvidence`。无效输出走失败状态，未知用量不补 0。证据仍是 `RUNTIME_RESULT_BOUNDARY_EVIDENCE.md`。本片没有改这道完成边界的接受规则。
- 应用入口仍是 `InterviewLabBridgeService.startTurn`。它在 `await` 之前复制已发布版本，再调用 `startExternalRun`。练习 SSE 仍由 `InterviewFlowController` 调用 `processMessage`，桥失败不会改成另一套引擎。
- `Application.config.adapter` 的存量值仍是 `legacy-sse-bridge`。`AgentVersion` 没有 rubric 列，`Run.status` 没有 TIMEOUT 或结果未知枚举。

## 本轮改动

- `createRuntimeEnvelope` 由服务端身份组装回合信封：`schemaVersion`、组织、工作区、用户、应用键、会话、Run、父 Run、请求键、purpose、版本指纹、能力、预算和截止时间。`userId`、`organizationId`、`requestKey` 和 `purpose` 不从 `input` 读取。信封冻结。Trace 上的 `runtimeEnvelope` 不重复放入候选人输入。
- purpose 只接受服务端显式值。评测调用传入 `EVALUATION`。`allowDraftVersion` 且没有显式 purpose 时是 `DRAFT_TEST`。客户端把 `application` 写成评测或录制，不会改变 purpose。`RECORDED_IMPORT` 在解析适配器之前拒绝，不创建 Run。
- 结构化事件写在原有 `turn.start` / `turn.end` / `run.failed` / `run.cancelled` 的 payload 里。结束、取消、时限耗尽、Provider 已请求但结果未知可以区分。时限和结果未知仍把 Run 记为 `FAILED`；取消仍是 `CANCELLED`。配置运行里原来的两句时限错误和「模型流未完整结束」改为对应异常子类，HTTP 仍是 409。流式检查点自己抛出的取消或 Trace 错误会原样继续抛出，不会改记成 Provider 结果未知。
- `ApplicationAdapterRegistry` 把 `legacy-sse-bridge` 和 `interview-turn` 指到同一个 Interview 回合适配器。未知 id 在 `startExternalRun` 之前拒绝。适配器只返回命令：固定版本、已批准策略和关联键。桥用认证用户 id 调运行时，并只写 `application_runs`。完成时只回写 `{ response }`。
- 没有新表、公开 API、权限模型或插件加载。旧练习控制器的方法签名没有改。

## 本轮实际验证

工作目录 `apps/api`。审查意见改完后实际重跑：

- `pnpm exec tsc --noEmit` 通过。
- 改动文件 `eslint --max-warnings 0` 通过。此前全量 `eslint src --max-warnings 0` 也通过，那次还不包含检查点失败原因的修正。
- `pnpm exec jest` 13 个文件、13 个套件 / 176 项通过。覆盖信封与事件、应用适配器、注册表、运行时、Interview 桥、外部 Run、结果边界、配置流、配置运行、评测、生命周期和练习 SSE。其中包含：检查点取消和 Trace 失败保持原错误，Provider 流中断仍是结果未知。

这些是合成单测。

## 远端 CI

`ec5d166` 的 Product verification run `46854181078` 里，`lint-type-test` 和两个 portfolio-edge 作业成功。`docker-build-test` 在「Verify isolated API, browser and recovery」被取消。最后一条有效日志是 `Auth fixture stage: first password login`，之后约 21 分钟没有输出，作业在大约 30 分钟时被取消。`ci-summary` 因此失败。

同一夹具在基线 `2f0cea5` 的 run `46850546397` 也是这样结束的，只是多打出了 `authenticated password change`。更早的绿运行 `46846659755`（`fba2ee95`）里，这整段大约 2 秒就通过。所以这不是 B1 信封把登录改坏，而是登录请求拦截和点击互相等待时，夹具可以一直挂到作业被取消。

随后的修正不放宽断言：登录点击不再等待会被路由挡住的页面重载；每个等待都有时限；整段超过 180 秒会带上阶段名退出。本机重跑了 `fixture-login-helper-contract.mjs`，通过。隔离 Docker 全链还没在这台机器上重跑。

## 未跑

全量 API Jest、Web / Agent Lab 的 typecheck 与 Vitest、隔离 Docker、浏览器黄金链、真实 Provider、远端 CI、部署和公网。

## 仍未关闭

- 能力声明仍只有 `message`。工具、知识和记忆没有进入这个信封的执行合同。
- 信封是回合级的。`turnId` 固定为 null，`persistedSession` 固定为 false，rubric 指纹固定为 null。会话级持久快照仍属于 B3。
- 适配器成功输出仍经旧的 graph-result 归一化。显式 `output` 对象里的额外字段会按 B1b 原样保存，服务不会把它当成权限或面试状态更新，也没有换成新的最终输出模式。
- 结构化事件里的用量是适配器报告值。缺失不是 0，也不是供应商账单。Interview 外部完成路径没有 Provider 用量，事件保持 `unknown`。
- 配置运行在模型调用途中写入的用量，若随后抛出的异常没有带上报告值，失败事件不会回读 Run 行再补一遍。时限在第一次模型请求前就是这种情况。
- 注册表仍是构造期可信对象。冻结信封和拒绝未知 id 不是动态插件沙箱，也不是公开插件市场。
- 本片通过不等于 B1 完成，更不等于整包验收。
