# 会话生命周期：快照、发布/取消、恢复与失败分类

- 日期：2026-12-08（Asia/Shanghai）
- 基线：`668bb7195e9b1d543158b75af6a204438e8e1eb9`（#91–#95）
- 性质：**目标设计**。整包仍 **NOT_ACCEPTED**。
- 同批：[薄编排](THIN_ORCHESTRATION.md) · [UX 状态](UX_STATES.md) · [评测](../acceptance/EVAL_HARNESS.md) · [发布闸](../acceptance/RELEASE_GATES.md) · [本迭代](../project/ITERATION_SCOPE_2026-12-08.md)

## 1. 已合入能力（对齐 tip）

| PR | 能力 | 生命周期含义 |
| --- | --- | --- |
| #91 | Interview 会话级版本快照 | 开场绑定已发布 AgentVersion；进行中会话不跟中途新发布漂移 |
| #92 | 发布/取消评测回执核验 | 发布与取消必须有可核验回执；失败态可恢复通知 |
| #93 | 多帧/团队会话收据与失败恢复文案 | 多帧与 team session 失败要可区分、可提示 |
| #94 | LabOperationLog 埋点 | publish / cancel / team sessions 写入操作日志，供审计与走查 |
| #95 | UI：加载态 vs 取消/错误 alerts | 评测加载用 status；取消/错误用 `role=alert`（见 UX_STATES） |

## 2. 主路径状态机（候选人面试）

```text
创建(选模式) → IN_PROGRESS(作答/追问)
                ↓
            结束请求 → 生成报告(点评阶段) → COMPLETED
                ↘ 放弃/超时策略 → ABANDONED
```

- 模式在创建时固定（见 THIN_ORCHESTRATION）。
- 「点评」是结束后的阶段，不是第三种 InterviewMode。
- Lab Run 经 Interview bridge 旁路关联：`externalRunId` / `externalSessionId`；策略版本来自会话快照，不与并发发布竞态（见既有 INTERVIEW_SNAPSHOT 证据文档）。

## 3. 缺口：无 ApplicationRun 的旧面试

### 现状
- 新面试路径会旁路创建/完成对应 Lab `ApplicationRun`。
- **没有**可用 ApplicationRun（或无法绑定已发布 AgentVersion）的历史面试：**不能**做会话级快照回填/恢复；bridge 侧以 `ConflictException` 拒绝（文案含「缺少可用 AgentVersion」「需要已发布的 Agent 版本快照」等）。

### 目标态设计（本迭代可实现的最小集）
1. **识别**：恢复入口先查是否存在与该 Interview 关联且版本可用的 ApplicationRun/快照；没有则归类为 `UNRECOVERABLE_LEGACY`。
2. **行为**：禁止静默「假装恢复」；API 返回明确冲突/不可恢复；UI 展示固定文案：「这场旧面试没有会话快照，无法继续；请新开一场。」并提供「新开一场」按钮。
3. **不迁移**：本迭代不做批量回填历史 ApplicationRun（成本高、金标不清）；只保证新会话 100% 带快照。
4. **观测**：LabOperationLog / 错误码可统计 `UNRECOVERABLE_LEGACY` 出现次数，供 GB-4 走查核对。

## 4. 发布 / 取消（Lab 评测）

- 发布与取消都必须：鉴权 → 平台校验 → 写回执 → 埋点。
- **业务确认 ≠ 平台校验**（见 RELEASE_GATES）：人点「可以发」不跳过自动化闸口。
- 取消要区分：`requested` / `stopped` / `committed`（勿把「已请求取消」当成「副作用已回滚」）。
- 幂等：同一操作键重复提交不得双写成功态。

## 5. 失败分类：模型错 vs 工具/超时

| 类别 | 含义 | 产品表现 | 评测归类 |
| --- | --- | --- | --- |
| `MODEL_REASONING` | 模型想错、胡编、跑题 | 可重试生成；保留 transcript | capability / 质量 |
| `OUTPUT_CONTRACT` | 输出不合 schema/围栏 | 拒收或降级；不计「质量通过」 | 合同回归 |
| `TOOL_FAILURE` | 工具/检索/DB 失败 | 明确错误；区分可重试 | harness / 平台 |
| `TIMEOUT` / `PROVIDER_UNKNOWN` | 超时或用量未知 | 不写成功；费用标 unknown | 平台 + 成本门 |

规则：评测失败时先对照 **outcome（环境终态）** 与 **transcript/trace**；有 OpenTelemetry/回执时优先判断是否工具层，再判定模型质量（对标 Google vibe→CE：区分想错与超时幻觉）。

## 6. 与薄编排的边界

- 生命周期迁移全部由代码完成；模型不得直接改 `Interview.status`。
- 会话内固定版本快照；新发布只影响之后新开的会话。
