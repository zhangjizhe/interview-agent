# Lab 关键路径埋点第一刀：LabOperationLog 覆盖 publish / cancel / team

- 日期：2026-12-08
- 分支：`feat/lab-critical-path-telemetry`
- 基线：`fa7ced4b1c6d32613200766ac0090c6f4d5f9a8b`
- 整包状态：**NOT_ACCEPTED**（本切片仅覆盖 Prisma 枚举迁移、操作日志白名单、服务层埋点写入与对应单测，未部署公网，未跑隔离全链路或真实模型）。

## 1. 事件清单（源码已核对）

扩展 `apps/api/prisma/schema.prisma` 中 `LabOperationAction` 与 `LabOperationObject`，并新增迁移 `apps/api/prisma/migrations/20261208000000_lab_critical_path_telemetry/migration.sql`：

| Action (`LabOperationAction`) | ObjectType (`LabOperationObject`) | `objectId` 来源 | `outcome` 规则 |
| --- | --- | --- | --- |
| `AGENT_VERSION_PUBLISH` | `AGENT_VERSION` | `versionId`（异常回退 `unknown-version`） | 新发布成功或已发布幂等成功记 `SUCCEEDED`；门禁拒绝、基线冲突或异常记 `REJECTED` |
| `EVALUATION_CANCEL` | `EVALUATION_RUN` | `evaluationId`（异常回退 `unknown-evaluation`） | 排队取消或运行中请求取消成功记 `SUCCEEDED`；身份不匹配或历史同步任务拒绝记 `REJECTED` |
| `TEAM_SESSION_START` | `TEAM_SESSION` | 已创建会话用 `session.id`，创建前失败回退 `agentId` / `new-team-session` | 首轮执行完成或进入 `WAITING_INPUT` 记 `SUCCEEDED`；校验、加载或执行失败记 `REJECTED` |
| `TEAM_SESSION_TURN` | `TEAM_SESSION` | `sessionId`（异常回退 `unknown-team-session`） | 本轮执行完成、等待输入或结束记 `SUCCEEDED`；状态冲突、不存在或执行失败记 `REJECTED` |

共用记录器与白名单：
- `apps/api/src/modules/agent-lab/lab-operation-recorder.service.ts`：`LabOperationRecorder`、`OPERATION_ACTIONS`、`OPERATION_OBJECTS`、`OPERATION_OUTCOMES`、`safeOperationObjectId`、`recordLabOperationWithFallback`。
- `apps/api/src/modules/agent-lab/agent-lab.module.ts`：注册并导出 `LabOperationRecorder`，无循环依赖。
- `apps/api/src/modules/agent-lab/agent-lab.service.ts`：复用 `OPERATION_ACTIONS` / `OPERATION_OBJECTS` 白名单并公开 `recordOperation`。

## 2. 写入点（源码已核对）

1. `apps/api/src/modules/agent-lab/agent-registry.service.ts` -> `publishVersion`
2. `apps/api/src/modules/agent-lab/evaluation-jobs.service.ts` -> `cancel`
3. `apps/api/src/modules/agent-lab/agent-team-runtime.service.ts` -> `startSession`、`submitTurn`

## 3. 如何在操作日志核对

通过现有 `GET /api/agent-lab/operation-logs`（`AgentLabController.operationLogs` -> `AgentLabService.operationLogs`）按固定字段过滤：
- `?action=AGENT_VERSION_PUBLISH&objectType=AGENT_VERSION&outcome=SUCCEEDED`（或 `REJECTED`）
- `?action=EVALUATION_CANCEL&objectType=EVALUATION_RUN`
- `?action=TEAM_SESSION_START&objectType=TEAM_SESSION`
- `?action=TEAM_SESSION_TURN&objectType=TEAM_SESSION`

返回记录保留既有 `LabOperationLog` 字段：`actorId`、`action`、`objectType`、`objectId`、`outcome`、`createdAt`。

## 4. 本轮实际验证

- `prisma generate --schema=apps/api/prisma/schema.prisma`：通过。
- `tsc --noEmit -p apps/api/tsconfig.json`：通过。
- `eslint --max-warnings 0`（改动文件）：通过。
- 相关 Jest 4 套件 / 49 项通过：
  - `apps/api/src/__tests__/agent-lab.service.spec.ts`（含 4 组新 action/objectType 过滤断言）
  - `apps/api/src/modules/agent-lab/agent-registry.service.spec.ts`（含新发布、幂等发布 `SUCCEEDED` 与门禁拒绝 `REJECTED` 断言）
  - `apps/api/src/modules/agent-lab/evaluation-jobs.service.spec.ts`（含 `EVALUATION_CANCEL` `SUCCEEDED` 与 `REJECTED` 断言）
  - `apps/api/src/modules/agent-lab/agent-team.runtime.spec.ts`（含 `TEAM_SESSION_START` / `TEAM_SESSION_TURN` 的 `SUCCEEDED` 与 `REJECTED` 断言）

## 5. 未做与边界

- 未改评分/准备度公式，未做整片 UI。
- 未执行全量 Jest、Web/Agent Lab Vitest、隔离 Docker PostgreSQL 实库迁移或真实模型调用。
- 整包产品仍为 **NOT_ACCEPTED**。
