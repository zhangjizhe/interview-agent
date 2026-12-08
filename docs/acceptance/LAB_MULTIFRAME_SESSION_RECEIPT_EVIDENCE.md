# Lab 多帧编排第一刀：agent-team 会话回执与失败可恢复 — 验收证据

- 分支：`feat/lab-multiframe-orchestration`
- 基线：`b8e54bd36b177be7a8581dbf8ffed1f747d66a74`
- 整包状态：**`NOT_ACCEPTED`**（本文件仅记录第一刀前端回执收紧与单测验证；未做后端联调、浏览器 E2E、公网部署或整包验收）

## 1. 范围

- 仅针对 `apps/agent-lab` 中 `AgentTeamWorkspace` 的会话启动（start）、轮次推进（turn）、检查点恢复（restore）与 Redis 增量事件补帧（replay）回执校验与失败态可恢复提示。
- 不修改后端 `agent-team-runtime.service.ts`、不重做路由表 UI、不新增埋点体系、不修改评分公式。

## 2. 改动（源码已核对）

1. 新增 `apps/agent-lab/src/team-session-receipt.ts`：
   - 导出 `requireTeamSessionReceipt(value, opts?)`：
     - 校验 `id` 为非空字符串（支持 `opts.expectedId` 精确匹配）；
     - 校验 `status` 属于 `ACTIVE` / `RUNNING` / `WAITING_INPUT` / `COMPLETED` / `FAILED`；
     - 校验 `checkpointSeq` 为有限 `number`；
     - 支持 `opts.requireTurnCount` 校验 `turnCount` 为有限 `number`；
     - 校验失败统一抛出 `结果未确认，请用 Session ID 恢复检查点或重试；勿假设已推进`。
   - 导出 `requireTeamEventsReceipt(value)`：
     - 校验 Redis replay 返回为数组，且每项为对象、`seq` 为有限 `number`、`type` 为非空字符串，否则抛出未确认错误。
   - 导出 `extractTeamSessionError(receipt)`：优先读取 `error` / `lastError` 非空文本。
2. 更新 `apps/agent-lab/src/AgentTeamWorkspace.tsx`：
   - `handleStartSession`、`handleSubmitTurn`、`handleRestoreCheckpoint` 在 `try` 内调用 `requireTeamSessionReceipt`，不通过时 `throw` 且不更新 `session` 状态、不显示成功文案。
   - 当 `status === 'FAILED'` 时允许 `setSession`（便于查看检查点与状态板），但 `notice` 明确显示失败态、附带 `error` / `lastError`（若有），并提示使用 Restore 恢复检查点或按状态重试 turn，绝不使用「已启动/已推进」成功语气；`turn` 返回 `FAILED` 时保留用户输入以便重试。
   - `handleReplayRedisEvents` 调用 `requireTeamEventsReceipt` 核验返回数组与事件 `seq`。
   - 对 `session.turnCount` / `session.maxTurns` / `session.state` / `session.history` 补充空值防御，避免最小合法回执触发渲染异常。
3. 扩展 `apps/web/src/agent-lab-team-workspace.test.tsx`：
   - 新增 start 缺 `id` / 非法 `status` 不显示「已启动」用例；
   - 新增 turn 回执 `FAILED` 显示失败文案与 Restore/重试提示且不显示「已推进」用例；
   - 新增 restore 核验通过展示「已从 PostgreSQL 恢复会话 ...」及 Redis replay 非法 `seq` 拒绝用例；
   - 新增 `requireTeamSessionReceipt` / `requireTeamEventsReceipt` 不变量单测。

## 3. 本轮实际验证

- `./apps/web/node_modules/.bin/vitest run --root apps/web src/agent-lab-team-workspace.test.tsx`：1 file, 7 passed (7/7)。
- `./apps/agent-lab/node_modules/.bin/tsc -p apps/agent-lab/tsconfig.json --noEmit`：退出码 0。
- `./apps/web/node_modules/.bin/tsc -p apps/web/tsconfig.json --noEmit`：退出码 0。
- `./node_modules/.bin/eslint apps/agent-lab/src/team-session-receipt.ts apps/agent-lab/src/AgentTeamWorkspace.tsx apps/web/src/agent-lab-team-workspace.test.tsx`：退出码 0。

## 4. 未做 / 未核实项

- 未执行后端真实 PostgreSQL / Redis / DeepSeek API 联调与端到端 Playwright 浏览器验收。
- 未执行全仓所有测试套件或 `apps/agent-lab` 生产构建部署。
- 本工作仅完成多帧编排第一刀前端回执契约收紧，整包仍为 `NOT_ACCEPTED`。
