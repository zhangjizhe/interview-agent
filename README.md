# 小面训练

[![Product verification](https://github.com/zhangjizhe/interview-agent/actions/workflows/ci-api.yml/badge.svg)](https://github.com/zhangjizhe/interview-agent/actions/workflows/ci-api.yml)
[![MIT](https://img.shields.io/badge/license-MIT-5045b8)](LICENSE)

开源面试练习软件。候选人用目标岗位和简历做模拟面试，查看评价依据和训练建议，并在「使用量」里看自己的练习次数和已核验费用。仓库名是 Interview Agent，候选人界面的名字是「小面训练」。

整包仍是 **NOT_ACCEPTED**。按本文把本机进程拉起来，只说明编排和文档可以对照；这不是商用交付，没有生产 SLA，也不保证学习效果或模型质量。历史验收记录见 [2026-10-08 交付报告](docs/DELIVERY-REPORT-2026-10-08.md)，那是当时的快照，不是本文的验收结论。

## 这是什么

默认产品是一个模块化单体：React、NestJS、Prisma、PostgreSQL、Redis、Milvus、Qdrant。模型调用走统一网关，示例里预留了通义千问和 DeepSeek。`apps/py-api` 是实验性后端，只在 Compose profile `py` 下额外启动，候选人页面仍代理到 NestJS。

候选人站点在登录后提供这些页面（`apps/web/src/App.tsx`）：

| 路径 | 作用 |
| --- | --- |
| `/`、`/practice` | 练习入口 |
| `/interviews` | 面试记录 |
| `/prepare/resumes`、`/prepare/jobs` | 简历与目标岗位 |
| `/interview/:id` | 作答 |
| `/reports/:id` | 评价 |
| `/training` | 训练建议 |
| `/usage` | 当前登录用户的使用量与练习额度 |
| `/settings` | 账号设置 |

`/usage` 已经接在候选人导航上。摘要只含本人数据；没有记录或费用未知时显示「尚无记录」或「未知」，不写成 0。统计周期是 UTC 自然月，每日窗口和重置时间按 Asia/Shanghai 显示。

Agent Lab 是另一个前端，地址是本机 `5175`。题库、MCP、Trace、评测和发布决策等管理接口要求 `ADMIN`。候选人站点的 nginx 对 `/api/agent-lab` 直接返回 404。注册时，只有用户名出现在 `ADMIN_USER_IDS` 里才会得到 `ADMIN`。用户名 `admin` 是保留名，不能注册。

## Agent 工程设计（2026-12-08）

整包仍 **NOT_ACCEPTED**。下列文档是产品/架构/验收统一口径（tip `668bb719…`）：

- [薄编排](docs/architecture/THIN_ORCHESTRATION.md)
- [会话生命周期](docs/architecture/SESSION_LIFECYCLE.md)
- [UX 关键态](docs/architecture/UX_STATES.md)
- [评测 Harness](docs/acceptance/EVAL_HARNESS.md)
- [GB-4 走查清单](docs/acceptance/GB4_WALKTHROUGH_CHECKLIST.md)
- [发布闸口](docs/acceptance/RELEASE_GATES.md)
- [老麦克部署设计](docs/runbook/PRODUCTION_DEPLOY_OLD_MAC.md)
- [本迭代范围](docs/project/ITERATION_SCOPE_2026-12-08.md)

**暂缓（非本迭代）**：多 Agent Swarm；云托管全家桶（Foundry/Bedrock 等）；Agentic RAG 大改。

## 这不是什么

- 不是真实面试里的实时答案工具，仓库里没有隐身浮层，也没有规避桌面共享的功能。
- 不是监考或反作弊产品。
- 没有支付、订阅或发票。
- `QUOTA_MONTHLY_INTERVIEW_LIMIT` 和数据库里的计划行是练习次数与调用次数上限，不是在线售卖的套餐。

## 用 Compose 启动

需要 Docker Engine 和 Docker Compose v2。在仓库根目录操作。

```bash
test -f .env || cp .env.example .env
openssl rand -base64 48
openssl rand -hex 32
```

已有 `.env` 时第一条命令不会复制，原来的密钥保持不变。`pnpm setup` 里的 `cp -n` 也是这个目的；这里不用 `-n`，是因为当前 GNU `cp` 提示它的行为以后可能改变。

把第一个随机值写入 `.env` 的 `JWT_SECRET`，把第二个写入 `AUTH_EMAIL_OTP_SECRET`。再把自己的模型密钥写入 `QWEN_API_KEY` 或 `DEEPSEEK_API_KEY` 至少一个。示例不再预填 `your_*_here`。`JWT_SECRET` 为空时，`docker compose config` 会失败。两个模型密钥都为空时，编排仍能通过配置检查，但 API 进程在 `NODE_ENV=production` 下会拒绝启动。邮箱验证码还要填写 SMTP 变量；邮件未配置时页面可以打开，注册、找回密码和修改密码会失败，已验证账号的密码登录不依赖这一次发信。不要提交 `.env`。

```bash
docker compose config --quiet
docker compose up -d --build
```

`pnpm docker:up` 与第二条命令相同，同样要求已经写好的 `.env`。`docker compose config --quiet` 在 `JWT_SECRET` 为空时会失败，这是编排里的必填检查。

默认会启动 `postgres`、`redis`、`qdrant`、`milvus-etcd`、`milvus`、`migration`、`api`、`web`、`agent-lab`。Milvus 的健康检查留了较长的启动时间。migration 成功之后 API 才会开始听端口。

```bash
docker compose ps
curl --fail http://127.0.0.1:3001/api/health
curl --fail http://127.0.0.1:3001/api/health/ready
```

`GET /api/health` 只表示进程还在。`GET /api/health/ready` 检查 PostgreSQL、Redis，以及镜像里的迁移是否都已应用。这两项都不证明模型、Milvus 或 Qdrant 可用。

| 入口 | 地址 |
| --- | --- |
| 小面训练 | http://127.0.0.1:5173 |
| Agent Lab | http://127.0.0.1:5175 |
| API | http://127.0.0.1:3001/api |

端口绑定在 `127.0.0.1`。同一台机器上的浏览器可以打开；这套编排没有 TLS，也没有公网入口。

停止容器用 `docker compose down`。它保留数据卷。`docker compose down -v` 会删卷，不能当作恢复手段。已有数据的升级、备份和回滚见 [运行手册](docs/runbook.md)。

## 环境变量

变量名和用途以 [`.env.example`](.env.example) 为准。下面只列启动练习产品时要分辨的名字。值只放在本机 `.env` 或部署系统的密钥管理里。

| 变量 | 用途 |
| --- | --- |
| `JWT_SECRET` | 签发登录令牌。Compose 拒绝空值。API 在 `NODE_ENV=production` 时也会拒绝空值。 |
| `JWT_EXPIRES_IN` | access token 有效期，示例为 `30m`。刷新令牌的 7 天周期在服务端代码里。 |
| `QWEN_API_KEY`、`QWEN_BASE_URL`、`QWEN_MODEL` | 通义千问。生产模式的 API 至少需要千问或 DeepSeek 其中一个密钥。 |
| `DEEPSEEK_API_KEY`、`DEEPSEEK_BASE_URL`、`DEEPSEEK_MODEL` | DeepSeek。 |
| `LLM_PRIMARY_PROVIDER` | 主模型，示例为 `deepseek`。 |
| `LLM_CB_FAILURE_THRESHOLD`、`LLM_CB_COOLDOWN_MS` | 瞬态失败熔断的次数和冷却毫秒。 |
| `POSTGRES_USER`、`POSTGRES_PASSWORD` | 本机数据库账号。示例里是本地占位，只适合绑定在回环地址上的开发库。改口令时连同宿主机 `DATABASE_URL` 一起改。 |
| `DATABASE_URL` | 宿主机上的 Prisma 和 `pnpm dev:api` 使用。Compose 的 `api` 与 `migration` 会另写一条指向服务名 `postgres` 的地址，不用这条 localhost。 |
| `REDIS_URL`、`QDRANT_URL`、`MILVUS_URL` | 宿主机开发时的数据服务地址。Compose 会在 API 容器里改成服务名。 |
| `AUTH_EMAIL_OTP_SECRET` | 邮箱验证码的 HMAC 密钥，至少 32 个字符，不要和 `JWT_SECRET` 相同。 |
| `AUTH_EMAIL_SMTP_HOST`、`AUTH_EMAIL_SMTP_PORT`、`AUTH_EMAIL_SMTP_SECURE`、`AUTH_EMAIL_SMTP_USER`、`AUTH_EMAIL_SMTP_PASSWORD`、`AUTH_EMAIL_FROM` | 发送注册、找回密码和修改密码验证码。`SECURE=false` 时要求 STARTTLS，`true` 时使用隐式 TLS。细节见运行手册。 |
| `AUTH_EMAIL_DAILY_LIMIT` | 每个邮箱每个 UTC 日的发送次数，含失败尝试。代码接受 1–20，示例为 8。 |
| `ADMIN_USER_IDS` | 逗号分隔的用户名。这些名字在注册时获得 `ADMIN`。 |
| `QUOTA_MONTHLY_INTERVIEW_LIMIT` | 可选的本人每月面试次数上限。留空或不是正整数时，不加这一层。 |
| `CORS_ORIGIN` | 浏览器直接访问 API 时的来源。候选人页面通过同源 `/api` 代理访问，不靠这项跨域。 |
| `LANGFUSE_PUBLIC_KEY`、`LANGFUSE_SECRET_KEY`、`LANGFUSE_BASE_URL` | 可选追踪。两个密钥都留空则不启用。 |
| `METRICS_TOKEN` | Prometheus 抓取凭据。留空则不提供抓取。 |

模型调用、向量写入和邮件都会访问你填入的外部服务，并可能产生费用。本仓库不代管这些账号。

## 账号、额度与模型

新账号要先通过 `POST /api/auth/registration-code` 收到邮箱验证码，再调用 `POST /api/auth/register`。密码是 12–128 个字符。用户名是 3–32 位小写字母、数字、`-` 和 `_`，并以字母或数字开头。保留名在 `apps/api/src/modules/auth/auth.service.ts` 的 `RESERVED_USER_IDS`。

邮箱已验证的账号，`AuthService.login` 在密码正确后直接签发会话。尚未验证邮箱的旧账号要先认领邮箱。修改密码和找回密码仍要验证码。密钥短于 32 字符，或 SMTP 主机、端口、发件人缺失时，发信接口返回「邮箱验证尚未配置，请联系部署管理员。」Compose 没有自带邮件服务器。

新组织的 `planId` 默认是迁移 `20260929001000_organization_quotas` 写入的 `free`：每月 3 场面试、100 次模型调用。`POST /api/interview/start` 会在事务里检查这个组织上限；若 `QUOTA_MONTHLY_INTERVIEW_LIMIT` 是正整数，再检查本人上限。超限返回 HTTP 429，正文代码是 `QUOTA_EXCEEDED`，并带剩余额度和北京时间重置时间。这不是付款后的套餐切换。

作答需要可用的模型密钥和供应商额度。启动检查只判断密钥非空，不探测供应商是否真能调用。费用未知时保持未知。

## 这套编排还缺什么

按上文可以把默认容器编排起来，并在邮件与模型都配置成功后在本机练习。它还不是完整的生产自托管：

- 默认编排没有 TLS。端口仍是本机明文 `http://127.0.0.1:5173`。`deploy/edge/nginx-https.example.conf` 只是一份未接入 Compose 的边缘示例：80 跳到 HTTPS，443 需要部署者自己的证书。`node --test scripts/ci/verify-https-edge.mjs` 只检查这份示例和一张临时证书，不代表整包已经上线 HTTPS。不要按本文去改 `interview.zhezone.cn`。
- 数据库示例口令只适合本机。端口已经绑在回环地址；一旦改成对网络开放，必须换成独立强口令。
- 没有内置 SMTP。没有可用邮箱服务时，不能注册，也不能找回或修改密码。
- `docker compose --profile observability up -d prometheus grafana` 依赖 `.local-backups/observability/` 里的本机文件。先运行 `node scripts/setup-observability.mjs`。该目录被 git 忽略，仓库不包含这些文件。
- `docker compose --profile py up` 会多启动实验性 `py-api`。候选人页面的 nginx 仍然指向 NestJS，不会因为这个 profile 改道。
- `pnpm infra:up` 只启动 PostgreSQL、Redis 和 Qdrant。它不启动 Milvus、迁移任务、API 或前端，不能代替上面的 Compose。
- `up` 不会做备份。升级已有数据库前使用运行手册里的快照和恢复演练。
- 真实模型质量、供应商账单、真机和公网 HTTPS 都不在本文范围内。整包仍未验收。

## 源码开发与检查

源码开发使用 Node.js 20 或更新版本，以及 pnpm 9.0.0。安装与类型生成：

```bash
pnpm install --frozen-lockfile
pnpm db:generate
```

宿主机 API 用 `pnpm dev:api`，前端用 `pnpm dev:web`。`.env` 里的 `NODE_ENV=development` 只影响这种宿主机进程；Compose 的 API 容器固定为 `production`。开发模式下空的 `JWT_SECRET` 会落到代码里的不安全默认值，不要把这个进程暴露到本机以外。已有数据库应用迁移用 `pnpm db:deploy`。`pnpm db:migrate` 是创建迁移的 `prisma migrate dev`，不是启动步骤。

仓库的检查入口是：

```bash
pnpm lint --max-warnings 0
pnpm typecheck
pnpm --filter api test:jest --runInBand
pnpm --filter api test:unit
pnpm --filter web test
```

GitHub Actions 还会跑生产依赖审计、PostgreSQL 迁移脚本和三个镜像构建。本地没跑过的命令不能写成通过。贡献约定见 [CONTRIBUTING.md](CONTRIBUTING.md)，安全报告见 [SECURITY.md](SECURITY.md)。

本文件对应的包装改动只核对了 Compose 配置渲染，没有在该环境里构建或启动容器，也没有重跑上述测试。远端结果以 Pull Request 的 Actions 为准。

MIT © 2026
