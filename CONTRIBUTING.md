# 贡献

小面训练是开源面试练习软件。欢迎修正缺陷、补齐与代码一致的文档、以及有测试保护的小步改进。整包仍是 NOT_ACCEPTED。一次 Pull Request 只处理一个主题，并写明实际跑过的检查。

请不要提交这些内容：

- 隐身浮层、规避桌面共享，或在真实面试中实时给答案的功能。本仓库不做监考或反作弊产品。
- 密钥、口令、访问令牌、`.env`、数据库转储、未脱敏日志或真实用户数据。
- 本机绝对路径。
- 为了让依赖审计变绿而新增的豁免、忽略项或放宽 `scripts/ci/security-audit.mjs` 的做法。已有补丁只在独立安全审查后改动。

## 准备

- Node.js 20 或更新版本，pnpm 9.0.0。
- 在仓库根目录执行 `test -f .env || cp .env.example .env`。已有 `.env` 不会被覆盖。只在本机文件里填写变量。`.env` 已被忽略。
- 阅读 [README](README.md)、[AGENTS.md](AGENTS.md) 和 [项目开发宪法](docs/PROJECT-CONSTITUTION.md)。以当前分支的代码为准；文档和代码冲突时，先改事实描述。

默认产品路径是 React、NestJS、Prisma 和现有数据服务。`apps/py-api` 是实验性实现，不要把它当成默认后端的修改依据。

## 开发

```bash
pnpm install --frozen-lockfile
pnpm db:generate
pnpm dev:api
pnpm dev:web
```

`pnpm infra:up` 只启动 PostgreSQL、Redis 和 Qdrant。完整的本机编排是 README 里的 `docker compose up -d --build`。宿主机开发进程读取 `.env` 的 `NODE_ENV=development`；Compose 的 API 容器使用 `production`。

已有数据库应用迁移用 `pnpm db:deploy`。需要新建迁移时才用 `pnpm db:migrate`，并提交 `apps/api/prisma/migrations` 里的 SQL。不要修改已经应用过的迁移文件。

## 检查

与改动相关的命令要实际执行。下面是仓库入口和 GitHub Actions「Product verification」使用的命令；没跑的不要写成通过。

```bash
pnpm lint --max-warnings 0
pnpm typecheck
pnpm db:generate
pnpm --filter api test:jest --runInBand
pnpm --filter api test:unit
pnpm --filter web test
pnpm --filter api eval:validate
pnpm build
```

API 的 Jest 在 Actions 里连接 Redis，并设置 `ANSWER_CACHE_TEST_REDIS_URL=redis://127.0.0.1:6379/15`。PostgreSQL 新库与升级检查是 `bash scripts/db/verify-phase2.sh`，它需要 Docker。生产依赖审计是：

```bash
node --test scripts/ci/security-audit-policy.test.mjs
node scripts/ci/security-audit.mjs
```

隔离镜像验收是 `bash scripts/ci/verify-built-api.sh <API镜像>`。它使用合成数据，不读取业务 `.env`，也不能代替真实模型或公网部署验收。

## Pull Request

1. 从最新的 `main` 开分支。
2. 说明改了什么、为什么、影响哪些接口或数据，以及你实际运行的命令和结果。
3. 写明没有运行的检查。整包未验收时，不要把局部通过写成商用交付、生产可用或学习效果。
4. 不要在说明、截图或日志里粘贴密钥和真实用户数据。
5. 等 CI。不要在检查失败时自行合并。

行为变更需要对应的测试。只改文档时，至少核对文档里的命令和代码是否一致，并写明容器或测试有没有真的跑过。
