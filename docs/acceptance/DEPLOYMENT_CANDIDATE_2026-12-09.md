# 发布候选验收记录 — 2026-12-09

**状态：候选已构建并完成隔离验收；生产迁移、容器切换和公网验收未完成。** 整包产品仍为 NOT_ACCEPTED。

## 变更范围

- 分支：`agent-lab`
- 源码提交：`33accdcdf06262367b3cdee1f33c3b4d5ec782b7` (`fix(api): defer Milvus clients until first use`)，已推送并读回 `origin/agent-lab`。
- 文件：`apps/api/src/modules/interview/services/resume-rag.service.ts`、`apps/api/src/modules/question-bank/question-vector-index.service.ts`、`apps/api/src/__tests__/resilience-pipeline-recovery.spec.ts`。
- 原因与修复：Stage API 曾在 Milvus 已停止时，于 Nest 服务构造阶段触发 `dns:milvus:19530` 解析并崩溃。两个可选/旧路径服务现在在首次实际使用时才创建 Milvus 客户端；回归检查构造两个服务不会调用 `MilvusClient`。
- 本提交没有新增依赖、API、数据库表或迁移。当前发布候选仍包含相对旧生产基线待应用的六份加性迁移；六份迁移已在隔离数据库副本验证，生产尚未执行。

## 源码和镜像验证

- `pnpm lint --max-warnings 0`、`pnpm typecheck`、`pnpm build`：通过。
- API Jest：133 个套件通过、8 个跳过；1,431 个测试通过、47 个跳过。Cache 测试 22/22；Portfolio site 测试 38/38。
- 从干净提交归档构建；归档 SHA-256：`16d52244ca3b248b31f7759f27c5b2c807bd0da4a81aae84eb81925f8e450b1e`。归档 1,394 项，实际 `.env` 文件 0，`.workbuddy` 文件 0。未把本机未跟踪 `.workbuddy/` 纳入构建。
- 三个目标镜像均带有精确 `33accdcdf06262367b3cdee1f33c3b4d5ec782b7` revision label：

| 镜像 | 目标机镜像 ID |
| --- | --- |
| `interview-release-api:33accdc-reviewed` | `sha256:21106aaf351fdb2f8bd2b445097d254f9c4657c1714c3ea34aca9393b884cce1` |
| `interview-release-web:33accdc-reviewed` | `sha256:2968a3f4d27ee98bef202b316cac440eec488e372e5f5e55eda9f177b6bb36a1` |
| `interview-release-agent-lab:33accdc-reviewed` | `sha256:65ccf482e1418eb2c50af2df10284cceebf92df44168763c0a1bbef0d1dd2683` |

Docker Hub 当时不可达，因此镜像在目标机从已验证的干净源码和静态产物本地构建，没有推送到 Registry。Web/Lab 仅复用当前本地 Nginx 基础镜像并替换静态目录；其源码与 API 一致，Git 差异中只有上列 API 文件。目标机生产和回滚镜像均未删除。

## 安全检查

- 构建上下文不含真实 `.env`；静态 Web/Lab bundle 扫描未发现环境文件、npmrc 文件或凭据匹配。`.npmrc` 镜像层仅包含公开 npm Registry 配置。
- 对三个最终镜像的全部 42 层、52,596 个文件做扫描：高置信应用凭据模式匹配 0，运行配置凭据匹配 0，高熵配置匹配 0，未读层 0。4 个应用高熵赋值已回查为运行时 UUID claim token，不是固定凭据；Yarn README 的 `circle-token` 是第三方徽章查询字段。另一个较大的 npm 缓存文本文件已单独全量检查，无赋值匹配。
- 镜像 `Config.Env` 未包含 API key；生产 secret 继续由运行时 Compose 环境提供，不在构建上下文或静态文件中。没有在记录中输出 credential value。
- 目标机 `~/deploy` 下 10 份 `.env` 的内容未改，权限从宽松权限收敛到 `600`；备份前读回确认 10/10 属主可读、组/其他不可读。SSH 失效后无法再次读取当前权限状态。

## 隔离目标机验收

- 使用生产数据的隔离副本运行 `codex-review-174a28c`，数据服务、端口和候选 API/Web/Lab 与生产隔离。Stage 的供应商密钥为禁用占位值，没有用生产模型密钥，没有进行真实模型质量或付费调用。
- 六份待应用迁移分别新增表/索引/外键、增加可空面试字段/索引或增加 enum 值；逐份核查无 drop、delete 或现存行更新。在隔离恢复库全部成功应用，readiness 的 PostgreSQL、Redis、migration 状态均为 `ok`。
  - `20261124000000_run_feedback_triage`
  - `20261202090000_interview_start_idempotency`
  - `20261206000000_interview_session_snapshots`
  - `20261207000000_agent_team_sessions`
  - `20261207120000_tenant_credits_ledger`
  - `20261208000000_lab_critical_path_telemetry`
- Stage HTTP 验收：API readiness 200；匿名 Interview 401；匿名 Lab admin API 401；Web root 200；Web 同源 Lab 管理旁路 404；Lab root 200；Lab admin 401。允许来源与不允许来源的 CORS OPTIONS 均 204，均没有 `Access-Control-Allow-Origin`，与切换前生产基线一致。
- 候选 API 容器保持 0 次重启；修复后日志没有再出现 Milvus DNS 失败。禁用 provider key 下的知识库 bootstrap 仍报 `Quota identity required`，不代表真实模型通过；没有调用真实 Provider。
- 克隆的生产 Milvus `resumes` 集合 `row_count=0`、ID 数为 0；Qdrant 没有 `interview_resumes` 集合，因此本次没有发现需回填的旧简历向量。该检查只覆盖克隆快照。

## 生产状态与未完成事项

- 切换前最近一次私网生产基线：API readiness 200；匿名 Interview 和 Lab admin 均 401；Web root 200；Web→Lab 旁路 404；Lab root 200、admin 401；两种 CORS OPTIONS 结果均无 ACAO。最近一次读回的服务镜像标签为现有 `:967d2eb`。这些是切换前检查，不是部署后检查。
- 只收敛了十份生产 `.env` 文件权限；生产数据库迁移服务和 API/Web/Lab 未重建或切换。未改生产数据卷。
- 尝试回读目标机发布目录时，SSH 用已配置身份被目标拒绝：`Permission denied (publickey)`；agent 无 identity。尚无有效生产备份的读回结果；之前生成备份命令的输出丢失，因此备份状态必须按**未知**处理。
- 生产迁移、应用切换、部署后私网/公网检查均未运行。公网复查曾观察到 Lab 域名 403、Portfolio API 超时，Interview 域名间歇性超时；这些路由和 Cloudflare 侧行为未能完整验收。技能要求的一次真实 SSE“推荐几篇 JavaScript 文章”也未执行。
- 远端隔离 stage 和 Milvus 只读克隆资源尚待清理；因 SSH 不通无法验证或清理。清理时不得删除生产数据卷或原有 `:967d2eb` 回滚镜像。

## 恢复部署顺序

1. 用户恢复经授权 SSH 后，以配置的目标主机和 pinned host key 执行无副作用连接检查；不要在聊天中传私钥。
2. 先查看 `~/deploy/release-33accdc-review-01a25951/production-backup`。存在 dump 时用 `pg_restore --list` 验证；不存在有效 dump 时先生成并验证 owner-only 新备份。未经验证的备份不能放行迁移。
3. 复核 Compose override 的镜像、端口、挂载和运行时环境变量键集未意外变化，再对生产运行独立 migration job。
4. 只切 API/Web/Lab。读回镜像 ID/revision、重启次数、readiness、匿名拒绝、路由隔离和 CORS；随后从独立网络验证真实 HTTPS 路由并做一次有界真实 SSE 检查，关联 Run/usage 记录且不输出密钥。
5. 若切换失败，只将 API/Web/Lab 回退到原 `:967d2eb` 镜像，不自动回滚加性数据库迁移。完成验收和记录后再清理隔离 stage/克隆。
