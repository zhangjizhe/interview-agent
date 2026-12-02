# 信任与发布门：本片证据

2026-12-02。分支 `cursor/trust-release-gate-efef`，从已合入的 `86d4a43e8a3c2a2ba04a03947da2888a4d165329`（PR #87）开出。

整包仍是 **NOT_ACCEPTED**。下面的检查是合成隔离环境和本机命令，不是商用发布，不是生产 RPO/RTO，也不是公网 HTTPS。

## 源码已核对

- 登录入口仍是 `POST /api/auth/login`。隔离烟测 `scripts/ci/verify-built-api.mjs` 用 `createFixtureUserSession` 走真实注册和密码登录。原先只拒绝了别人的目标岗位，没有拿对方的练习会话做读、结束、删除和作答。
- `POST /api/interview/start` 的 `Idempotency-Key` 原来只写 Redis，而且候选人首页、评价页和训练复测都没有发送这个头。超时后换一次请求会再创建一场并再记一次 `INTERVIEW_START`。
- `POST /api/interview/:id/end` 在 `reserveEnd` 把状态写成 `COMPLETED` 后，已有报告的重复请求直接返回，不再调用 `beginFinalEvaluation`。服务里对同一最终评价运行原来会在 `PENDING` 以外再次标成 `RUNNING` 并允许再派模型。
- 备份恢复仍是 `scripts/ci/verify-built-api.sh` 后半段：PostgreSQL `pg_dump` / `pg_restore` 后用 `scripts/ci/pg-dump-compare.mjs` 比完整 SQL，Milvus、etcd、Qdrant 停写后复制数据目录到新容器，再跑 `verify-vector-recovery.cjs`。
- 默认 Compose 的 web 仍是 `127.0.0.1:5173:80`。`apps/web/nginx.conf` 只 `listen 80`。

## 本轮改动

- 隔离烟测增加 `scripts/ci/verify-session-isolation.mjs`。两个已登录合成用户互相访问练习会话、记忆路径、简历路径和使用量。插入的面试和 `INTERVIEW_START` 账本在断言后删除。
- 练习创建把 `Idempotency-Key` 和请求指纹写进 `interviews`，唯一约束是组织 + 用户 + 键。相同键再次提交返回原来的面试，不第二次扣额度。键冲突只认 `startIdempotencyKey`，账本自己的唯一约束仍按额度故障处理。未完成的创建回执放在该账号的 `localStorage`，关闭标签页后同一个浏览器仍能重放。另一个浏览器或设备没有这把键。候选人确认「已核对，允许再次创建」、创建成功或额度拒绝后才清掉。
- `beginFinalEvaluation` 只把 `PENDING` 抢成 `RUNNING`。已经在跑或失败的最终运行返回 `inFlight`，结束接口返回 409，不把该运行标成失败，也不再派一次模型。已有正式报告的重复结束仍直接返回。
- `deploy/edge/nginx-https.example.conf` 不接入 `docker-compose.yml`。80 重定向到 HTTPS，443 读取 `/etc/interview-edge/tls/` 下的证书，并把请求体上限设为 12 MiB，避免 nginx 默认 1 MiB 在 API 的 10 MiB 简历限制之前返回 413。检查是 `scripts/ci/verify-https-edge.mjs`。默认站点 `apps/web/nginx.conf` 仍没有这项上限。

没有改评分、准备度、支付、依赖审计豁免，也没有部署。

## 本轮实际验证

- API Jest：`interview-lifecycle.start.spec.ts`、`evaluation.service.spec.ts`、`quota.service.spec.ts`，3 个套件 27 项通过。
- Web Vitest：`interview-start.test.ts`、`CandidateWorkflow.test.tsx`、`JourneyAudit.test.tsx`、`TrainingPage.actions.test.tsx`、`TrainingPage.reads.test.tsx`，5 个文件 48 项通过。
- `pnpm --filter @interview-agent/api exec tsc --noEmit` 通过。`pnpm --filter @interview-agent/web exec tsc --noEmit` 通过。改动文件 ESLint `--max-warnings 0` 通过。
- `node --test scripts/ci/verify-https-edge.mjs` 通过。默认 Compose 断言仍是回环 5173、没有 443。本机 nginx 1.24.0 对改到非特权端口的示例执行 `nginx -t` 成功。`openssl s_server` 用临时证书完成了校验域名的 TLS 握手，明文请求的响应不以 `HTTP/` 开头。证书和监听都在临时目录，进程已退出。
- 本机构建 `interview-api:verification` 成功。第一次 `sudo bash scripts/ci/verify-built-api.sh interview-api:verification` 在 PostgreSQL 比较前退出 127：`sudo` 的 PATH 里没有 `node`。那一次日志里，登录隔离 11 项和 Redis 故障恢复已经打印 PASS，不能把它写成恢复演练通过。
- 第二次把当前 `node` 放进 PATH 后，同一条脚本退出码 0。Built API smoke **147/147**（原 136 项加上本片 11 项登录隔离）。日志包含：`PASS complete PostgreSQL schema/row-multiset/sequence equality after restore`、`PASS restored: actual Milvus question and Qdrant vector/payload`、`PASS isolated recovery drill; synthetic data only, no production RPO/RTO claim`。Redis 故障是 readiness 503、liveness 200，随后 25/25 就绪。`external` 模型没有调用；日志写的是 synthetic local provider。
- 跑第二次之前，本机 `iptables-legacy` 的 FORWARD 策略是 DROP。已改成 ACCEPT，否则内部网络里的 Milvus 到不了 etcd。这是这台机器的防火墙，不是仓库配置。

## 未跑

- 全量 API Jest、全量 Web Vitest、浏览器黄金链、Lab 浏览器和策略浏览器。
- 真实模型、供应商账单、部署、公网解析和 `interview.zhezone.cn`。
- 生产备份窗口、异地副本、真实 RPO/RTO。

## 仍开放

- 不带 `Idempotency-Key` 的开始请求仍会新建一场并记账。这是旧客户端、直接调用，以及换了浏览器或设备之后的缺口，不是已关闭。同一个浏览器关闭标签页后，回执还在 `localStorage`。
- 简历上传、题库文件/URL 导入、目标岗位重复创建、预览报告 `generate-report` 仍没有服务端幂等回执。
- 最终评价失败后，重复结束不会自动再跑模型。没有报告时仍要人核对，本片没有加自动补评。
- 第一次成功结束仍会尝试一次候选人画像写入。重复结束在报告已存在时提前返回。这不证明画像写入费用为零。
- 作答重试沿用已有的 `clientMessageId`。没有这个标识的提交仍会新写一条消息。
- 浏览器缓存隔离、旧包刷新、真机和混版回滚仍以 `SESSION_CACHE_ISOLATION.md` 为准，本片没有重做。
- HTTPS 示例没有挂到默认编排。整包不是已上线 HTTPS。

隔离演练使用合成账号和合成练习行，结束时删除这些行。通过不等于产品交付。
