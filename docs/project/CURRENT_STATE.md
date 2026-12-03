# Current state

2026-12-03 B2 首个只读知识工具（分支 `cursor/b2-knowledge-read-tool-df77`，基线 `986456682b195d58c35134952763f4cdfc2a9e53` / PR #89，未合并、未部署）：
- **源码已核对**：配置运行原先直接读资料集合并写 `data.read`。非空工具绑定和记忆绑定仍拒绝。`executor.ts` 仍可直接调 MCP。B1a、B1b 和 PR #89 的信封、事件、Interview 适配器没有重做。
- **本轮改动**：只有 `knowledge.read` 从 `ConfiguredRuntimeService.execute` 进入 ToolRunner。带一次调用预算、进程内禁用、服务端审批和资料引用。Trace 回执不含资料正文。没有新表，没有新账本类型，没有记忆绑定。
- **本轮实际验证**：`apps/api` 的 `tsc --noEmit` 通过；改动文件 ESLint `--max-warnings 0` 通过；相关 Jest 8 套件 / 104 项通过。证据见 [只读知识工具](../acceptance/KNOWLEDGE_READ_TOOL_EVIDENCE.md)。
- **未跑**：全量 Jest、Web / Agent Lab、隔离 PostgreSQL 套件、浏览器脚本、隔离 Docker、真实模型和部署。
- **边界**：B2 未关闭。完整 B1 仍未关闭。整包仍是 NOT_ACCEPTED。本片不是可商用交付。

2026-12-02 B1 剩余合同（分支 `cursor/b1-runtime-envelope-f56e`，基线 `2f0cea5d76d884951c92dd654423f871f5ec7b7f` / PR #88，未合并、未部署）：
- **源码已核对**：B1a 注册表和 B1b 结果边界已在基线上，本片没有重做。运行上下文原来没有统一信封；Trace 原来没有可区分结束、取消、时限和 Provider 结果未知的结构化事件；Interview 回合直接写在桥里，没有 ApplicationAdapter。能力仍只有 `message`。
- **本轮改动**：服务端身份组装并冻结回合级运行信封，客户端输入里的用户、组织和请求键不会覆盖它。`RECORDED_IMPORT` 在启动适配器之前拒绝。结构化事件附在原有 Trace 上。流式检查点自己抛出的取消或 Trace 错误会原样继续抛出，不会改记成 Provider 结果未知。`legacy-sse-bridge` 与 `interview-turn` 走同一个 Interview 回合适配器；未知应用适配器在创建 Run 之前拒绝。适配器只给出固定版本命令，桥负责关联，不让适配器改面试状态或权限。会话级持久快照没有做。
- **本轮实际验证**：审查修正后，`apps/api` Jest 13 套件 / 176 项通过；`tsc --noEmit` 通过；改动文件 ESLint `--max-warnings 0` 通过。证据见 [B1 信封与应用适配器](../acceptance/RUNTIME_ENVELOPE_APPLICATION_ADAPTER_EVIDENCE.md)。
- **远端 CI**：`ec5d166` 的 run `46854181078` 里 lint 和 portfolio-edge 成功，`docker-build-test` 在邮箱登录夹具挂住后被 30 分钟上限取消，`ci-summary` 失败。基线 `2f0cea5` 的 run `46850546397` 停在同一夹具。随后让登录点击不再和路由互相等待，并给夹具加上 180 秒退出。本机只重跑了登录辅助合同。新的隔离全链以推送后的 CI 为准。
- **未跑**：全量 Jest、Web / Agent Lab typecheck 与 Vitest、本机隔离 Docker、浏览器黄金链、真实模型和部署。
- **边界**：完整 B1 仍未关闭。整包仍是 NOT_ACCEPTED。本片不是 B2–B5，也不是可商用交付。

2026-12-02 开源 SaaS 第四片：信任与发布门（已合入 `2f0cea5d76d884951c92dd654423f871f5ec7b7f` / PR #88；实现分支 `cursor/trust-release-gate-efef`，未部署）：
- **源码已核对**：真实登录烟测原来只拒绝别人的目标岗位。练习开始的幂等键只在 Redis，候选人三个创建入口都没发送。重复结束在已有报告时会直接返回。默认 Compose 仍是 `127.0.0.1:5173` 明文。
- **本轮改动**：烟测增加两个登录用户对练习会话、记忆、简历路径和使用量的互相拒绝，并在断言后删除合成行。开始请求把键和指纹写入 `interviews`，相同键不第二次扣 `INTERVIEW_START`。未完成回执留在该账号的 `localStorage`，关闭标签页后仍可重放；换浏览器不行。最终评价只抢占 `PENDING`，重叠运行不再派第二次模型。HTTPS 示例未接入 Compose，并把请求体上限设为 12 MiB。
- **本轮实际验证**：相关 API Jest 3 套件 27 项、相关 Web Vitest 5 文件 48 项、API/Web `tsc --noEmit`、改动文件 ESLint 通过。`verify-https-edge.mjs` 通过，含本机 `nginx -t` 和临时证书的回环 TLS 握手。隔离脚本第二次退出码 0：Built API smoke 147/147，PostgreSQL 恢复比较通过，Milvus 题目与 Qdrant 向量恢复通过。第一次退出 127，是 `sudo` 找不到 `node`，发生在数据库比较之前，那次不算恢复通过。证据见 [信任与发布门](../acceptance/TRUST_RELEASE_GATE_2026-12-02.md)。
- **未跑**：全量 Jest/Vitest、浏览器黄金链、真实模型、部署和公网。
- **边界**：整包仍是 NOT_ACCEPTED。隔离恢复不是生产 RPO/RTO。HTTPS 示例不是已上线 HTTPS。不带键的开始、上传、导入、岗位重复创建和预览报告仍没有服务端回执。

2026-12-02 开源 SaaS 第三片：候选人黄金链双证据（分支 `cursor/golden-dual-evidence-85c2`，基线 `265302387444fc218d931e24dbc158f3a6c8c77d`，未合并、未部署）：
- **源码已核对**：隔离入口仍是 `scripts/ci/verify-built-api.sh`、`scripts/ci/verify-golden-interview.mjs` 和 `apps/web/e2e/golden-interview-loop.mjs`。API 探针原来只数账本，没有读公开的 `GET /api/usage/summary`。浏览器探针在第一片已经会读本人 `/usage`。
- **本轮改动**：API 探针补上与浏览器一致的本人用量读取：次数等于两条 `INTERVIEW_START`，种子 free 计划剩余 1 场；费用不是 `known` 时必须为 null。没有改评分、准备度或评测校准，没有新验收体系。
- **本轮实际验证**：离线黄金合同 10 项通过。聚焦命令 `FIXTURE_BROWSER_SCOPE=golden` 第一次因本机旧 iptables-legacy `FORWARD DROP` 使 Milvus 连不上 etcd，退出码 1。清掉该主机残留后，同一条现有脚本退出码 0：Built API smoke 136/136、API 黄金探针（含用量）、浏览器黄金链（含本人用量和固定合成分 45/80/62.5）、合成 SMTP、Redis 故障、PostgreSQL 与向量恢复。证据见 [双证据记录](../acceptance/CANDIDATE_GOLDEN_DUAL_EVIDENCE_2026-12-02.md)。
- **远端 CI**：run `46835025837`，提交 `79fa091`，五项 success。`docker-build-test` 日志含完整隔离范围：45 行 presentation persistence、API/浏览器黄金链与本人用量、策略与 Lab 浏览器、以及恢复演练。`externalModelWork` 为 false。`lint-type-test` 结论为 success；未从该日志另抄 Jest 总数。
- **未跑**：部署和公网。**本片没有跑真实模型质量**；没有供应商密钥，隔离网络也不访问外网。
- **边界**：工程链退出码 0 不是学习效果，也不是商用验收。整包仍是 NOT_ACCEPTED。45/80/62.5 是合成阶段的固定输入结果。

2026-12-02 开源 SaaS 第二片：对外自托管包装（已合入 `265302387444fc218d931e24dbc158f3a6c8c77d` / PR #86；实现分支 `cursor/self-host-packaging-2045`，未部署）：
- **源码已核对**：默认编排是根目录 `docker-compose.yml`。API 容器 `NODE_ENV=production`，空的 `JWT_SECRET` 由 Compose 拒绝，空的模型密钥由 `configuration()` 拒绝。`AuthService.login` 对已验证邮箱的账号直接签发会话；注册、邮箱认领、改密和找回仍走 `AuthEmailService`。候选人 `/usage` 在 `apps/web/src/App.tsx` 与导航中。组织默认计划来自迁移 `20260929001000_organization_quotas` 的 `free`（每月 3 场面试、100 次模型调用）。`QUOTA_MONTHLY_INTERVIEW_LIMIT` 只是额外的本人上限。
- **本轮改动**：重写 README，新增 CONTRIBUTING.md 与 SECURITY.md。`.env.example` 去掉会被当成已配置的占位密钥，并把宿主机 `DATABASE_URL` 写成完整 URL。运行手册的登录描述改为与 `AuthService.login` 一致。README 与 CONTRIBUTING 用 `test -f .env || cp .env.example .env` 复制示例环境文件，已有 `.env` 不覆盖。没有改业务代码，没有加服务，没有写审计豁免。
- **本轮实际验证**：本机没有 Docker 引擎。安装的 Docker Compose v2.32.4 对从最终 `.env.example` 复制、只写入非空 `JWT_SECRET`、模型密钥保持为空的临时 `.env` 执行 `docker compose config --quiet` 成功。渲染出的 API 为 `NODE_ENV=production`，`DATABASE_URL` 指向 `postgres:5432`，两个模型密钥为空。空 `JWT_SECRET` 在插值阶段失败。默认服务为 postgres、redis、qdrant、milvus-etcd、milvus、migration、api、web、agent-lab。`--profile observability` 的 config 成功，secret 指向 `.local-backups/observability/`；该目录不存在，profile 没有启动。临时 `.env` 已删除。
- **未跑**：`docker compose up`、镜像构建、`pnpm lint`、`pnpm typecheck`、API Jest、Web Vitest、依赖审计、真实模型和部署。
- **边界**：文档通过不等于容器已拉起，也不等于产品交付。整包仍是 NOT_ACCEPTED / 未商用。没有支付、订阅或公网变更。

2026-12-02 开源 SaaS 第一片：候选人使用量摘要与服务端练习配额（已合入 `a83c5ad` / PR #85；实现分支 `cursor/usage-quota-slice-c25b`，未部署）：
- **源码已核对**：`GET /api/usage/summary` 原本只按组织汇总 `INTERVIEW_START`。`QuotaService.consume` 已在 `POST /api/interview/start` 的创建事务里强制组织月度上限，并在配置了 `QUOTA_MONTHLY_INTERVIEW_LIMIT` 时再卡本人上限。账本类型仍只有 `LLM_CALL` 与 `INTERVIEW_START`。费用在 `SessionCost.costStatus` 和 `UsageLedger.metadata.estimatedCostCny`，未知保持 null，不另建计费表。
- **本轮改动**：摘要改为只聚合当前登录用户。返回面试次数、成功评价次数、调用次数、已核验 token 与费用，以及 UTC 自然月和 Asia/Shanghai 日历日。无记录或未知费用用 `none` / `unknown` 和 null，不写成 0。超限的 `QUOTA_EXCEEDED` 带剩余额度和北京时间重置时间。候选人导航新增 `/usage`。完整模拟、单技能、训练复测和报告里的再开一场都走原来的 `POST /api/interview/start`。
- **本轮实际验证**：`pnpm lint --max-warnings 0` 通过；`pnpm typecheck` 通过（api、web、agent-lab）。API Jest 7 个套件 40 项通过（usage-summary、usage.service、quota.service、tenant.interceptor、exception-filter.security、metrics.security、interview-lifecycle.start）。Web Vitest 49 文件 / 478 项通过。审查后再跑 usage-summary 与 usage.service，11 项通过：没有面试编号的 `LLM_CALL` 预留，在 `SessionCost.llmCalls` 能覆盖预留次数时，使用已核验的会话 token 和费用；多出来的预留仍是未知，不记为 0。账本的 `(interviewId, type)` 唯一约束不变，没有把多次调用写进同一条面试记录。
- **未跑**：隔离 Docker 黄金链浏览器门（`golden-interview-loop.mjs` 已补 I05 读自己的用量，本轮没有跑）、全量 API Jest、真实 Provider、部署和公网。
- **边界**：本片不是产品交付。整包仍是 NOT_ACCEPTED / 未商用。没有支付、订阅或套餐切换。

2026-12-02 候选人练习界面视觉收口（分支 `cursor/practice-ui-polish-11ba`，未部署，未改 API / 数据 / 鉴权）：
- **源码已核对**：练习入口仍是 `HomePage` 的 `/`、`/practice`、`/interviews`，定向训练是 `TrainingPage`，正式评价是 `ReportPage`，作答房间是 `InterviewPage`。品牌名仍是「小面训练」，字体仍是系统字体，主色仍是 `#4f46c8`。
- **本轮改动**：把首页、练习设置、面试记录、训练建议、正式评价和作答房间收到同一套工作室表面（卡片、按钮、间距、加载 / 空 / 错误状态）。去掉作答房间里的表情符号标题和「面试 #id」碎片。没有新增技能、分数或产品能力，准备度不足时仍显示「证据不足」。
- **本轮实际验证**：`apps/web` Vitest 48 文件 / 472 用例通过，`tsc --noEmit` 通过，改动文件 ESLint `--max-warnings 0` 通过。Chrome 合成数据截图仅用于界面预览，不是真实候选人、真实模型或商用验收。
- **生产漏洞已用官方补丁升级，未写入豁免**（2026-12-02，同一分支）：`cross-spawn` 7.0.6 → 7.1.2（GHSA-ghv9-86vm-4v8m，并带上 7.1.1 的后续 Windows 注入修复 GHSA-w3gc-668g-rf8f）；`react-router` / `react-router-dom` 7.18.4 → 7.18.5（GHSA-2rq8-3rm6-2w8f、GHSA-qhgm-jj2j-75wj，官方说明是服务端路由清单与 turbo-stream 解码，候选人端只使用客户端路由）；`ws` 5.2.5 → 5.2.8（GHSA-37g9-w4hg-h9qr）。本机 `node scripts/ci/security-audit.mjs` 通过，剩余 high 只有已复核的 zod 本地补丁。开发依赖 `jsdom` 仍使用 `ws` 8.21.0，同一 GHSA 的 8.x 修复线是 8.23.0，但它不在 `pnpm audit --prod` 里，没有为它改测试运行时。
- **远端 Product verification（run 46813802059，提交 `6df0a8a`）失败**：当时锁文件仍是上述旧版本。Lab 浏览器竞态修复仍保留，不改 Lab 业务。`7f1dfd1` 的生产审计步骤已通过；`lint-type-test` 里「查看 eval 的逐项证据」失败是因为默认 Agent 要等 effect 提交后才读取评测列表。读取已改为使用同一默认 Agent，不必再等那一拍。选择、发布规则和请求内容没有改。
- **边界**：整包产品仍是 NOT_ACCEPTED / 未商用交付。未跑真实 Provider 或真机验收。

2026-11-24 安全加固、多 Agent 链路缺陷修复与隔离全链路验收（分支 `feat/security-circuit-breaker-95`，本机隔离验证通过，未替换生产容器，未触碰 `.env`/真实 Token）：
- **修复两个真实多 Agent / 网关生产缺陷**：
  1. `LlmGatewayChatModel.buildGatewayPayload`：修复 `withStructuredOutput` 传入纯对象 `{ role: 'system' | 'user' | 'assistant', content }` 时因缺少 `getType()`/`_getType()` 而静默降级为 `role: 'user'` 的缺陷，已回退读取 `m.role` 并补单测（`llm-gateway-chat-model.usage.spec.ts`）。
  2. `LlmGatewayService.recordProviderFailure`：收紧熔断器语义，`400/422` 请求侧参数/契约校验错误不再触发进程级熔断，避免单个非法请求把整条 Provider 通道打挂，已补单测（`llm.gateway.circuit.spec.ts`）。
  3. `MultiAgentService.stream`：将 `STREAM_WHITELIST` 从 `['reviewer', 'respond_directly', 'executor']` 收敛为 `['reviewer', 'respond_directly']`，消除 `executor` 中间步骤输出与 `reviewer` 终态回复重复拼接泄漏到候选人气泡的缺陷。
- **P1 服务端幂等与测试/E2E 治理**：
  - `InterviewLifecycleController.startInterview`（`POST /api/interview/start`）新增租户+用户隔离的 `Idempotency-Key` 原子防重、并发 `409` 拦截与结果回放（含单测 `interview-lifecycle.start.spec.ts`）。
  - `LangfuseService` 改为延迟加载 SDK，修复全量 Jest 崩溃；对齐 `llm-gateway.fallback.spec.ts` DeepSeek 主备配额用例。
  - 全部隔离 Playwright E2E（Lab MCP/Builder/Catalog/DataGovernance/SessionRevocation、Auth Email、Web `ia_auth_session_v1`、ResumesPage 核对流程、Golden Loop）与 `fixture-policy-browser.cjs` 统一账本计量断言已对齐新版 UI 与全量 Embedding 计量。
  - `examples/portfolio-site/src/articles.json` 完成 16 篇薄弱工程文章深度重写，Node 22 构建与 36/36 单测通过，并已按 `publish.sh` 安全发布至本机 `127.0.0.1:8787`。
- **本轮实际验证（2026-11-24，Node 20.20.2 + 隔离 Docker）**：
  - `pnpm lint --max-warnings 0`、三端 `typecheck` 通过；5 个核心 Jest 套件 40/40 通过（前序全量 API Jest 124 套件/1338 用例、Web+Lab Vitest 48 文件/472 用例、PG 迁移恢复 42/42 用例通过）。
  - 隔离 Docker 全量验证（`scripts/ci/verify-built-api.sh`，内部网络阻断外网 Provider，无 `.env`）：Built API smoke **136/136**、`verify-question-presentation-store` **45/45**、`verify-golden-interview.mjs`（DeepSeek `127.0.0.1:1` 熔断自动回退千问）、`lab-isolated-acceptance.mjs`、`auth-email-runtime.mjs`、`interview-policy-admission.mjs`（含 20 项 Web 策略/上传/超时/恢复子套件）、`golden-interview-loop.mjs`、Redis 故障恢复（`readiness 503/liveness 200` + `25/25` 并发就绪）、PostgreSQL dump/restore 等价性（13+1）与 Milvus/etcd/Qdrant 离线备份恢复演练 **全部 PASS**。
  - **边界声明**：以上均为本地隔离合成 Provider/SMTP 验收，**整包产品仍保持 NOT_ACCEPTED / 未商用交付**；真实 Provider 质量/费用账单核对、真机设备与公网 HTTPS 生产部署仍为待办。

2026-11-23 安全加固与架构收敛进展（分支 `feat/security-circuit-breaker-95`，未部署，未触碰 `.env`/真实 Token）：
- **PR #74 阻塞已修复并推送**：`feat/lab-shell-mobile` 新增单文件提交 `e3c7525`（先展开 `details.mcp-scope` 再断言完整文案可见），已推至 `origin/feat/lab-shell-mobile` 等待远端 `Product verification` 全绿。
- **双模型熔断兜底与主备路由**（`81ea23b`）：`LlmGatewayService` 实现千问 + DeepSeek 进程级 `CLOSED/OPEN/HALF_OPEN` 瞬态熔断与 `401/402/403/404` 永久隔离，默认主备切换为 DeepSeek 优先、千问热备（`LLM_PRIMARY_PROVIDER` / `LLM_CB_FAILURE_THRESHOLD` / `LLM_CB_COOLDOWN_MS` 已写入 `docker-compose.yml` 与 `.env.example`）；`MultiAgentService` 移除 `'qwen'` 硬编码并对齐定价目录 `deepseek-flash`。
- **Embedding 账本全量收口**（`81ea23b`）：`ResumeRAGService`、`KnowledgeBaseService`、`MilvusLongTermMemory` 在存在 `tenantContext` 时统一走 `LlmGatewayService.embedText()` 纳入配额与 `UsageLedger`。
- **防刷限流与边缘隔离**（`81ea23b`）：`examples/portfolio-site/src/app.mjs` 移除客户端可控请求头 `oai-authenticated-user-id` 限流绕过风险，改为仅按边缘可信 IP 限流并补防伪造测试；`apps/web/nginx.conf` 阻断 `/api/agent-lab`（404）并屏蔽票据路径访问日志。
- **P1 空房间原子条件删除**（`c6b1dcc`）：`InterviewLifecycleController.deleteInterview` 改为原子 `deleteMany`（`status: 'IN_PROGRESS'`、`messages: { none: {} }`、`report: { is: null }`），非空或已完成面试返回 `409 ConflictException`。
- **本轮本地验证**：`apps/api` / `apps/web` / `apps/agent-lab` 三端 `tsc --noEmit` 0 错误通过；6 个核心 Jest 套件（`interview-lifecycle.start.spec.ts` + 5 个 LLM 安全/熔断/定价/配额/缓存套件）32/32 通过。Node 20+ ESLint/Vitest/个人站单测、Docker 隔离浏览器验收与测试坑 Token 零泄露实测待执行；**整包产品仍保持 NOT_ACCEPTED / 未交付**。

2026-11-19费用只读核对：用户报告千问额度消耗9元，尚未与供应商账单对上。Nov18本机有1条网站助手Qwen Plus完成记录，估算0.0010108CNY；另1条LLM准入记录缺费用证据。运行中简历向量服务存在绕过统一账本的直接embedding路径（源码已于 2026-11-23 `81ea23b` 收口进 `LlmGatewayService`，运行容器尚未重建）；未知不记零，不能据此归因9元。私有账本只更新到Nov16。详见[费用核对](../acceptance/COST_RECONCILIATION_2026-11-18.md)，用户已确认百炼/DashScope API消费账单；待补模型/金额及统计时段。本次未调用模型或修改服务。

2026-11-19: preparation workflow checkpoint completed locally; **whole product NOT_ACCEPTED / not delivered**. User requires product, design and supported-device acceptance before delivery. Binding criteria: [commercial gate](../acceptance/COMMERCIAL_PRODUCT_DESIGN_GATE.md).

Jobs now validate save/activation receipts, lock ambiguous writes across remount, allow read-only reconciliation inside the editor, retain drafts and restore keyboard focus. Resume feedback is adjacent and state-specific, pending job reference reads block submission, malformed summary rows fail as reads, storage-quota preflight does not send/freeze uploads. Preparation metadata, focus and tablet/landscape controls refined. Final45 related tests, types/lint/Docker/diff passed;27 bounded viewport probes plus final recovery portrait/landscape and synthetic browser flows verified. [Evidence, exact versions and limitations](../acceptance/PREPARATION_PRODUCT_DESIGN_ACCEPTANCE.md). No real model/RAG/persistence or physical-device pass claimed.

## Deployment / release boundary

Branch agent-lab, base7405555946f2f68c921915a8fee03184e702f04b + large earlier uncommitted API/Lab/Web/site WIP. No commit/push/merge. Candidate manifest11ae77053423… only isolated verification. Live5173 remains prior95fbbf3f… and rollback interview-web-rollback-journey-nov18; backend/data volumes/grants/secrets unchanged.

Last recorded CI43812962156 failed dependency security audit; remote status not refreshed. Current exact-source CI, reviewed scope and release/recovery remain mandatory. The earlier75-test Web session/cache/snapshot candidate remains undeployed; see SESSION_CACHE_ISOLATION.md.

## Remaining scope

Real preparation→interview→persisted report/evidence→training/retest, model quality and cost receipts; whole-site design/accessibility/state review, supported engines and actual iPhone/Android WeChat/mobile Chrome; server mutation idempotency, provenance and full resume/file-URL knowledge; target HTTPS/backup/recovery and CI all remain open. No provider/email or real user upload this phase. Fixture origins/tabs/servers and temporary viewport override were cleaned up.

Earlier normal-session observation of a saved resume/missing job was not re-read here; historical9 other-scoped rows were not reassigned. Topic routing: CONTEXT_INDEX.md; prioritized work: TASKS.md. Previous context archived in archive/context-before-preparation-acceptance-2026-11-19/.
