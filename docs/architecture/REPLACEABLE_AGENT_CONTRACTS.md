# 可替换 Agent 架构合同与迁移

日期：2026-10-19。状态：目标设计；未列明已实施的接口均为PROPOSED，不能当成现有SDK/API。产品规划见 [完整规划](../product/SELF_BUILT_AGENT_PLATFORM_PLAN.md)。

## 当前与目标

当前：React双应用→NestJS模块化单体→Interview/Lab服务→LangGraph或配置型模型工作流→Gateway/数据。B1a改动中AgentRuntimeService通过构造期Registry包装既有实现（PR46精确CI验收并合并）。Interview 存量配置仍写 `legacy-sse-bridge`，2026-12-02 起与 `interview-turn` 同走回合适配器，会话快照仍未做。Single/Finite 仍拒绝非空工具绑定和记忆绑定。2026-12-03 起，显式资料集合绑定的单次只读 `knowledge.read` 从配置运行进入 ToolRunner；其余工具仍未迁。

目标：领域状态与权限、版本和发布证据稳定，具体引擎/模型/检索/评测/观测可以替换。保留Prisma/PostgreSQL事实来源；Redis和向量索引不是身份/发布事实来源。

## Ports与适配器

| Port（拟定） | 输入/输出核心合同 | 默认实现/迁移 | 必须满足的约束 |
| --- | --- | --- | --- |
| RuntimeAdapter | manifest、capabilities、validate/prepare/execute；版本快照、结构化事件、最终输出 | 包装现有LangGraph及single/finite；再注册新引擎 | 不自行改业务状态/权限；有界模型/工具/时间/费用 |
| ApplicationAdapter | 应用领域输入→固定版本Run；最终输出→业务命令/证据 | Interview先做回合一致性，再会话快照 | 领域拥有会话与报告；Run版本与实际policy一致 |
| ToolProvider | schema、effect、execute、receipt、cancelCapability | MCP/builtin通过ToolRunner，不允许直调Provider | 调用前查权限/禁用/审批/预算；副作用未知不重试 |
| RetrievalPort | 查询、用户/组织、来源版本、结果/引用 | 保留Milvus/Qdrant；不先替换数据库 | 租户过滤、出处、大小与索引版本可追溯 |
| MemoryPort | 记忆范围、证据、写入/查询/删除 | 保留当前Redis/Mem0/Milvus后端 | 短期/长期分开；跨用户隔离，删除可验证 |
| EvaluatorAdapter | 版本化样本/实际输出/参考/Rubric→Score与证据 | 先包装规则；再人工/模型Judge | 错误/弃权非0分，未经校准不参与正式门 |
| ExperimentRepository | 固定数据集/评测器/Agent版本、重复/切片/比较 | 复用现有Prisma评测/发布模型 | 不变证据、同集可比、账本未知保留 |
| TelemetryExporter | 已脱敏结构化Run/Span/Score；投递回执 | 现有Langfuse可选；未来OTel/商业端 | 尽力观测失败不阻断业务；强制审计另行处理 |
| InterviewConnector | 标准化外部session/report/event；来源与许可 | 默认自建；未来具体平台官方API | 外部ID映射、签名、幂等、限额、删除；无权限即禁用 |

接口采用NestJS InjectionToken+类型合同，避免服务名字符串散落；具体命名与签名在B1实现时冻结。此处不增加未被真实入口使用的空Registry。

## 统一运行信封（目标）

`schemaVersion, organizationId, workspaceId, userId, applicationId, sessionId, runId, parentRunId, turnId, requestKey, purpose, agentVersionSnapshot, input, capabilities, budget, deadline, traceContext`。

身份从认证服务端上下文产生，不接受适配器或用户覆盖。purpose区分PRODUCTION / DRAFT_TEST / EVALUATION / RECORDED_IMPORT；录制不能升级为真实调用证据。

版本快照指向不可变AgentVersion，并含workflow/prompt/tool/knowledge/rubric/model-policy指纹；具体模型实际解析版本另写Trace。发布currentVersion指针不改已创建快照。现有Bridge本轮只保证回合内Run与policy同源；会话级持久快照需单独加性迁移。

运行输出包含状态、finalOutput、真实资源使用、费用证据状态、错误分类和结构化事件引用。结束、取消、超时、Provider已请求但结果未知必须可区分。

## 核心状态与故障

- Interview业务状态与Run状态分别持久化，通过应用层显式映射；模型输出不直接UPDATE任意状态。
- 任务领取/心跳/完成CAS使用现有PG租约；过期任务保留失败和已知费用，不自动重放。
- 准备阶段完成能力校验、资产指纹核对和预算预留后才发出模型请求；适配器缺能力返回明确错误，不静默换引擎。
- 取消只承诺实际实现的边界；在途外部调用不宣称已撤回/退款。
- Trace导出是可选副本。版本策略和安全审计是必需事实，后续必须与可选遥测拆开；当前Bridge catch-and-continue不能据此称为发布策略强制执行。
- SSE传输恢复、checkpoint恢复与外部副作用重试是三个不同合同，分别验收。

## 可替换性合同测试

每个RuntimeAdapter至少通过：未知能力拒绝、同输入/固定版本的输出Schema、预算耗尽前拒绝、租户/用户隔离、取消边界、异常费用、重放幂等、实际Trace、工具审批/禁用。每个EvaluatorAdapter至少通过：指标范围/方向、异常/弃权、评测器版本、来源标记、重复样本与同集比较。Exporter需脱敏、超时、退避上限、投递幂等、失败不改发布事实。

替换测试只要求相同合同，不要求不同模型产生完全相同文本。语义效果用冻结对比集与置信区间衡量。

## 外部平台的未来接入步骤

1. 明确具体服务、地域、账号/API授权与数据使用许可；未确认不得猜测endpoint或抓取私有题库。
2. 固定官方API/SDK合同和最小权限；凭据仅存服务器配置/密钥管理，不进入AgentVersion或Trace正文。
3. 先接去敏Trace/结果导出和只读导入，再考虑启动外部任务；签名验证、幂等、速率与费用限制独立配置。
4. 规范化原始分数范围、方向、单位、Rubric/模型版本、参考答案与来源；缺项标unknown，不直接平均不同量纲。
5. 使用沙盒/录制/合成账号验合同，之后才以用户授权有界真实Canary验接通；录制不签真实质量。
6. 支持关闭、数据删除传播与导出回自建系统。外部断开不丢领域数据；发布权始终在本地门禁。

## 迁移与回滚

B1只包装现有运行路径并做双实现合同回归；B2逐个工具切换到ToolRunner，不一次迁移全部工具；B3加会话快照和稳定事件；B4增加EvaluatorAdapter与人工校准；B5才开放受控候选生成。旧HTTP接口保留兼容，schema加字段先可空/回填验证再约束；不清账本或改组织归属。回滚切回前一已发布应用版本，保留新历史和迁移字段；需要副作用补偿时提供明确收据，不能伪称事务回滚外部调用。

## B1a实现边界（2026-10-20，PR46精确CI验收并合并）

RuntimeAdapterRegistry/Nest工厂已接入runAgent的准备与执行，包装legacy与single/finite，并以message能力拒绝未知或不支持的适配器。构造期注册对象/manifest为可信服务端配置，不是动态插件或沙箱。领域仍负责workspace、版本和Run终态/CAS/Trace/费用；队列准入与外部桥保留旧路径。

B1a 当时的 context 和返回值仍是既有执行输入/graph-result 形状。2026-12-02 起 prepare/execute 额外收到回合级信封，返回值仍走 graph-result，二者都不等于上文完整运行信封或统一事件存储；其他Ports仍PROPOSED。替代实现目前只有受限合成合同证据，不能声称真实生产引擎切换或完整B1完成。证据入口：docs/acceptance/RUNTIME_ADAPTER_REGISTRY_EVIDENCE.md。

B1b增量（本地限定实链验收通过）：runAgent完成前经runtime-result.contract校验显式output/旧response对象；无效输出走既有失败状态/CAS/Trace，保留格式有效的适配器报告用量与估算，未知不补零。无API/schema/权限变更，非语义质量/完整信封/统一事件或真实账单。详见RUNTIME_RESULT_BOUNDARY_EVIDENCE.md；首新镜像API91/浏览器/严格恢复通过，精确CI待核。

## B1 剩余合同增量（2026-12-02，未合并，不是完整 B1）

在既有 Registry 与 B1b 边界上增加回合级运行信封和结构化事件，并把 Interview 回合接到 `ApplicationAdapterRegistry`。`legacy-sse-bridge` 与 `interview-turn` 是同一回合适配器；未知应用适配器在创建 Run 之前拒绝。身份、purpose 和 requestKey 来自服务端上下文。`RECORDED_IMPORT` 不启动适配器。适配器返回固定版本命令，领域服务写 Run、应用关联和完成输出。

这仍不是上文的完整运行信封或统一事件存储。`turnId` 为空，会话快照未持久化，rubric 指纹为空，能力仍只有 message。结束、取消、时限和 Provider 结果未知在 Trace 事件中区分；Run 状态没有新枚举，时限与结果未知仍记 FAILED。旧 graph-result 完成边界保留。证据：`docs/acceptance/RUNTIME_ENVELOPE_APPLICATION_ADAPTER_EVIDENCE.md`。

## B2 增量（2026-12-03，未关闭）

配置运行在资料集合非空时调用 `knowledge.read`。ToolRunner 记录调用和结果，并执行预算、审批和进程内禁用。来源是记录修订和内容哈希，资料正文不进入 Trace。记忆绑定、MCP 直调和其余工具都还没迁。这不是 B2 完成，也不是完整 B1。证据：`docs/acceptance/KNOWLEDGE_READ_TOOL_EVIDENCE.md`。
