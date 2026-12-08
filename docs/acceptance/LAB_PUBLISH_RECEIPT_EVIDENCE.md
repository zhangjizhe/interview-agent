# Lab 编排可靠性第一刀：受控自进化发布与取消回执证据

- **分支**：`feat/lab-orchestration-reliability`（基线 `main` `92a7858b1c8ba69ead5b8e8d5146891125c9f228`）
- **状态**：未合并、未部署，**整包产品仍为 `NOT_ACCEPTED`**。

## 范围
收紧 `apps/agent-lab/src/ControlledEvolutionWorkspace.tsx` 中 `publish` 与 `cancelEvaluation` 的前端回执核验，避免 HTTP 200/201 但回执内容不符或状态未对齐时产生假成功。不涉及多帧编排、埋点、后端接口修改或整页 UI 重做。

## 改动
1. **`publish` mutation**（`apps/agent-lab/src/ControlledEvolutionWorkspace.tsx`）
   - **源码已核对**：后端 `AgentRegistryService.publishVersion` 返回 `{ ...version, releaseGate }`；对已发布版本幂等返回时 `releaseGate.matchedRules` 包含 `RG-000:already-published`。`AgentRegistryService.getAgent` 返回含 `currentVersionId` 与 `currentVersion` 的 Agent 记录。
   - `mutationFn` 内核验 `POST /agent-lab/agents/:agentId/versions/:versionId/publish` 响应：`id === candidateVersionId`、`agentId === activeAgentId`、`status === 'PUBLISHED'`，且 `releaseGate?.outcome?.allowed !== false`。
   - 随后读回 `GET /agent-lab/agents/:agentId` 核对 `id === activeAgentId`、`currentVersionId` / `currentVersion.id` 与目标版本一致，且 `currentVersion.status`（若存在）为 `PUBLISHED`。任一核验或读回失败均抛出：`发布结果未确认，请刷新 Agent/版本后核验，勿重复假设已发布。`
   - 核验通过后，若 `releaseGate.matchedRules` 含 `RG-000:already-published`，反馈 `版本已是正式版，未重复发布。`；否则反馈 `管理员发布完成，该版本已成为当前正式版本。`
2. **`cancelEvaluation` mutation**（`apps/agent-lab/src/ControlledEvolutionWorkspace.tsx`）
   - **源码已核对**：后端 `EvaluationJobsService.cancel` 返回 `Evaluation` 对象（含 `id`、`status`、`cancelRequestedAt`）。
   - `mutationFn` 内核验响应 `id` 与请求 `id` 一致、`status` 属于已知集合 `['PENDING', 'RUNNING', 'COMPLETED', 'FAILED', 'CANCELLED']`，且满足 `cancelRequestedAt` 为合法 ISO 时间戳，或任务已处于终态（`COMPLETED` / `FAILED` / `CANCELLED`）且 `cancelRequestedAt` 为空。不满足则抛出：`取消结果未确认，请刷新评测任务状态后核验。`
   - 若确认记录了 `cancelRequestedAt`，反馈 `取消已受理；在途调用可能仍产生费用，等待样本边界结算。`；若已处于终态且未记录 `cancelRequestedAt`，反馈 `评测任务已结束（<status>），请核验最终状态；本次未确认取消请求。`
3. **单元测试**（`apps/web/src/components/ControlledEvolutionWorkspace.test.tsx`）
   - 补齐 `publish` 缺失字段、错 `versionId`、错 `agentId`、非 `PUBLISHED` 状态、读回 `currentVersionId` 不对齐 5 项失败用例。
   - 补齐已发布幂等路径（`RG-000:already-published`）诚实文案用例。
   - 补齐 `cancelEvaluation` 错 `id`、未知 `status`、运行中缺少 `cancelRequestedAt` 3 项不显示已受理用例，以及确认 `cancelRequestedAt` 与已终态 2 项反馈用例。

## 本轮实际验证
- Vitest：`./apps/web/node_modules/.bin/vitest run --root apps/web src/components/ControlledEvolutionWorkspace.test.tsx` — **27/27 通过**（含原有 17 项与新增 10 项）。
- ESLint：`./node_modules/.bin/eslint --max-warnings 0 apps/agent-lab/src/ControlledEvolutionWorkspace.tsx apps/web/src/components/ControlledEvolutionWorkspace.test.tsx` — **通过（0 warnings）**。
- TypeScript：`tsc -p apps/agent-lab/tsconfig.json --noEmit` 与 `tsc -p apps/web/tsconfig.json --noEmit` — **均通过**。

## 未做与缺口
- 未在本机运行全量 Web/API 测试、构建、隔离 Docker 浏览器 E2E、真实模型调用或公网部署。
- 前端单测基于 `fetch` mock，未直接连接真实后端进程联调。
- 整包产品仍为 **`NOT_ACCEPTED`**。
