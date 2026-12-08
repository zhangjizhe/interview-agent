# 薄编排：确定性模式路由与单模式内推理

- 日期：2026-12-08（Asia/Shanghai）
- 基线：`origin/main` `668bb7195e9b1d543158b75af6a204438e8e1eb9`（含 #91–#95）
- 性质：**目标设计**。本文只定义口径和边界，不代表已实现，不改变整包 **NOT_ACCEPTED**。
- 同批文档：[会话生命周期](SESSION_LIFECYCLE.md) · [前端状态](UX_STATES.md) · [评测 harness](../acceptance/EVAL_HARNESS.md) · [发布闸口](../acceptance/RELEASE_GATES.md) · [本迭代范围](../project/ITERATION_SCOPE_2026-12-08.md)

## 1. 一句话

面试流程的「去哪一步、用哪个模式」由**代码里的确定性路由**决定；模型只负责**当前模式内部**的领域推理（出题、追问、点评、建议）。不上多 Agent Swarm，不做「让模型自己决定调度谁」。

## 2. 产品边界（先于架构）

- 产品是开源 SaaS「小面训练」：候选人用目标岗位和简历做**正规面试练习**，看评价依据和训练建议。
- **不做**真实面试中的实时答案工具，没有隐身浮层，没有规避桌面共享的功能（与根 [README「这不是什么」](../../README.md#这不是什么) 一致）。
- 因此编排层不提供、也不预留「面试进行中实时给答案」的模式入口。

## 3. 模式清单：现状与目标

现状（源码已核对，`apps/api/prisma/schema.prisma`）：

```prisma
enum InterviewMode {
  FULL_SIMULATION   // 首页按钮「完整模拟」
  SKILL_PRACTICE    // 首页按钮「单技能练习」
}
```

`apps/api/src/modules/agent/interview-agent.service.ts` 按 `ctx.interviewMode` 选择模式上下文，缺省 `FULL_SIMULATION`。

目标态映射（设计命名，**不新增枚举**，Phase 1 不改 schema）：

| 设计称呼 | 现有承载 | 模式内领域推理 | 路由依据 |
| --- | --- | --- | --- |
| 模拟官 | `FULL_SIMULATION` | 围绕岗位综合问答、按蓝图推进轮次 | 会话创建时由用户选择并持久化到 `Interview.mode` |
| 陪练 | `SKILL_PRACTICE` | 聚焦一项已选技能，提示与纠偏更直接 | 同上，且要求已选 `practiceSkillId` |
| 点评 | 面试结束后的最终评价与报告（`/reports/:id`） | 依据回答与证据生成评价、训练建议 | 面试状态进入结束流程后，由生命周期触发，不由模型选择 |

「点评」不是第三个 `InterviewMode` 值，而是生命周期的一个阶段（见 [SESSION_LIFECYCLE](SESSION_LIFECYCLE.md)）。这样避免把「流程阶段」和「练习类型」混成一个枚举。

## 4. 确定性路由规则

1. **路由输入是结构化事实，不是模型输出**：用户在首页选择的模式、会话已持久化的 `Interview.mode`、`Interview.status`（`IN_PROGRESS` / `COMPLETED` / `ABANDONED`）、是否已有报告。
2. **会话内模式不可变**：一场面试从创建到结束使用创建时的模式；要换模式就新建一场。
3. **模型不能改路由**：模型返回的文本里即使出现「切换到点评」「结束面试」等意图，也不直接改状态；状态迁移只走既有生命周期接口（开始、作答、结束）。
4. **未知模式拒绝**：路由表里没有的模式值在进入模型调用之前拒绝，不静默回退到默认模式（与 [REPLACEABLE_AGENT_CONTRACTS](REPLACEABLE_AGENT_CONTRACTS.md) 中「未知应用适配器在创建 Run 之前拒绝」同一原则）。
5. **路由可测**：每个路由分支至少有一条确定性单测（输入事实 → 期望模式/阶段），不依赖真实模型。

## 5. 编排分层

```text
候选人/Lab 请求
  └─ 确定性路由（模式 / 生命周期阶段 / 权限 / 额度）   ← 代码，可单测
       └─ 模式内工作流（单条最简链路：准备 → 模型 → 校验输出 → 写回）
            └─ 模型网关（千问 / DeepSeek）+ 工具（经 ToolRunner）
```

原则：

- **先最简 workflow**：每个模式一条直线流程；需要分支时用代码条件，不用第二个「调度 Agent」。
- **领域状态归领域**：Interview 业务状态与 Run 状态分别持久化，模型输出不直接更新任意状态（沿用 REPLACEABLE_AGENT_CONTRACTS「核心状态与故障」）。
- **会话固定版本**：模式内推理使用 [会话级版本快照](SESSION_LIFECYCLE.md)（#91），中途发布新版本不改变进行中的会话。
- **失败分类下沉**：模式内失败区分「模型想错 / 输出不合规」与「工具失败 / 超时 / Provider 结果未知」，见 SESSION_LIFECYCLE 第 5 节。

## 6. 明确不做（本迭代）

- 多 Agent Swarm、成百上千个 Agent 互相调度。
- 让模型充当路由器决定下一个 Agent。
- 云托管 Agent 平台全家桶（Foundry / Bedrock 等）。
- Agentic RAG 大改（检索链路重构）。

Lab 里已有的 `AgentTeamWorkspace`（agent-team-v1）是管理端的实验工作区，不作为候选人面试主路径的编排方式，本设计不扩展它。

## 7. 对标（外部经验，只取原则）

| 对标 | 取用的原则 | 在本仓的落点 |
| --- | --- | --- |
| Anthropic「Building effective agents」：workflow vs agent | 能用预定义代码路径（workflow）就不用自主 agent；复杂度只在收益明确时增加 | 模式路由与生命周期用代码；模型只做模式内生成 |
| Meta「Thin Orchestrator」思路 | 编排层尽量薄：只做路由、状态、权限、预算；智能放在被调用的能力里 | 编排不持有领域 prompt 逻辑；领域推理在各模式的运行时内 |
| OpenAI Agents：Model + Tools + Instructions | Agent 的最小构成是模型、工具、指令；交接（handoff）是显式的 | 模式内 = 固定版本的 systemPrompt（会话快照）+ 经 ToolRunner 的工具 + 显式指令；模式切换是代码交接 |

对标只用于说明取舍，不引入这些厂商的托管服务或 SDK。

## 8. 与本仓现状的关系

- [REPLACEABLE_AGENT_CONTRACTS](REPLACEABLE_AGENT_CONTRACTS.md)：定义 RuntimeAdapter / ApplicationAdapter 等可替换端口。本文的「模式内工作流」落在 ApplicationAdapter → RuntimeAdapter 这一层；本文不新增端口。
- #89 回合信封 / 应用适配器、#90 `knowledge.read` / ToolRunner：工具调用已有统一入口，本文不改。
- #91 会话级版本快照：保证模式内推理版本稳定，是薄编排的前置。

## 9. 可验收点（供 Phase 1 选用，非本 PR 实现）

- [ ] 路由分支表有确定性单测：`FULL_SIMULATION`、`SKILL_PRACTICE`、结束后进入点评阶段、未知模式拒绝。
- [ ] 会话中途发布新版本，后续回合仍用会话快照版本（#91 已有回归，复核即可）。
- [ ] 代码审查确认没有「由模型输出决定下一模式/阶段」的路径。
