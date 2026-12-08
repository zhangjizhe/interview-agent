# Lab UI 体验缺口第一刀（可用性第 4 步）验收证据

- 分支：`feat/lab-ui-experience-gaps`
- 基线：`14f178aebbf37cf672ff99702478e0e21b4d442f`
- 状态：**整包产品仍保持 `NOT_ACCEPTED`**（本切片仅修复受控自进化工作区的 2 项前端状态/反馈缺口，未包含真实模型验收、端到端部署或公网发布）。

## 源码已核对与本轮改动

1. **加载空态误导**：`apps/agent-lab/src/ControlledEvolutionWorkspace.tsx`
   - 在 `evaluations.isLoading` 或首屏 `agents.isLoading && !evaluations.data` 且非 `evaluations.isError` 时，渲染 `<p role="status">正在读取评测任务…</p>`。
   - 仅在 `evaluations.isSuccess && evaluations.data.length === 0` 时渲染空态文案「尚无评测记录。提交有界任务后，进度与证据会在这里更新。」。
2. **取消反馈不一致 / 失败不可感知**：`apps/agent-lab/src/ControlledEvolutionWorkspace.tsx`
   - 将 `cancelEvaluation.isPending` 纳入 `busy`，取消请求进行中禁用其它关键操作按钮。
   - 新增 `feedbackState`（`{ text: string; kind: 'status' | 'error' }`）：所有 mutation `onError` 及取消未确认结果（`!result.recorded`）渲染 `role="alert"`，其余成功反馈继续渲染 `role="status"`；既有取消/发布文案与门禁/评分逻辑未改。
3. **聚焦单测与 E2E 对齐**：
   - `apps/web/src/components/ControlledEvolutionWorkspace.test.tsx`：补充加载态到空态转换、取消进行中禁用关键按钮及错误/未确认反馈 `role="alert"` 断言。
   - `apps/web/e2e/lab-business-assertions-evidence.mjs`：将 400 业务断言拒绝后的反馈等待从 `role="status"` 同步为 `role="alert"`，以匹配组件错误语义。

## 本轮实际验证

- Vitest（`apps/web/src/components/ControlledEvolutionWorkspace.test.tsx`）：29/29 通过。
- ESLint（`--max-warnings 0`，针对改动文件）：通过（0 warning / 0 error）。
- TypeScript（`tsc --noEmit`）：`apps/agent-lab` 与 `apps/web` 均通过。

## 未运行 / 未包含

- 未运行全量 Jest/Vitest、隔离 Docker 全链、Playwright E2E、真实模型调用与公网 Lab 部署。
- 未改动评分公式、发布门禁、后端 API、CSS 视觉及 `AgentTeamWorkspace` / timeline。
