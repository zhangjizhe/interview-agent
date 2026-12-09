# 评测 harness：产品级统一口径

- 日期：2026-12-08（Asia/Shanghai）
- 基线：`origin/main` `668bb7195e9b1d543158b75af6a204438e8e1eb9`（含 #91–#95）
- 性质：**产品级统一口径（设计）**。`docs/harness/*` 仍是工程实现与阈值的有效文档，本文不取代它们，只把它们放进同一个验收框架。
- 整包状态：**NOT_ACCEPTED**。

## 1. 与旧 harness 文档的关系

| 文档 | 作用 | 与本文关系 |
| --- | --- | --- |
| [docs/harness/HARNESS.md](../harness/HARNESS.md) | 数据集 → 运行 → Trace → 评估器 → 对比 → 报告 → 发布决策的流水线 | 本文沿用这条流水线 |
| [docs/harness/DATASET.md](../harness/DATASET.md) | Golden Dataset（30 Case / 60 回答）与切片合同 | 必过集 / 挑战集的切分在此基础上定义 |
| [docs/harness/EVALUATOR.md](../harness/EVALUATOR.md) | 评估器指标与校准 | outcome 评分的依据 |
| [docs/harness/FAILURE_TAXONOMY.md](../harness/FAILURE_TAXONOMY.md) | 失败标签（WRONG_QUESTION、HALLUCINATION 等） | 失败归因时使用；本文另加「模型想错 vs 工具/超时」的系统层区分 |
| [docs/harness/RELEASE_GATE.md](../harness/RELEASE_GATE.md) | `release-gate/v5` 数值门禁 | 回归集的判定阈值以它为准 |
| [docs/acceptance/RELEASE_GATES.md](RELEASE_GATES.md) | 发布闸口的产品口径 | 本文产出的证据进入该闸口 |

## 2. 三组对照概念

### 2.1 outcome vs transcript

| | 定义 | 例子 | 判定方式 |
| --- | --- | --- | --- |
| **outcome（结果）** | 会话结束后，数据库与页面上的**最终状态** | 面试状态为 `COMPLETED`；报告已生成且归属正确；额度只扣一次；发布后 `currentVersionId` 指向目标版本 | 读回持久化状态 / API 响应，确定性断言 |
| **transcript（过程）** | 到达结果的**过程记录**：每回合题目、回答、追问、工具调用、回执 | 追问是否针对回答；是否重复题；回执是否诚实 | 评分器 + 人工走查 |

规则：

- outcome 通过**不等于** transcript 通过。例如报告生成了（outcome ✓），但评价引用了回答里不存在的证据（transcript ✗，`MISSING_EVIDENCE`）。
- 页面显示「成功」但读回状态不一致，按 outcome ✗ 处理（#92 发布/取消回执核验、#93 团队会话回执核验就是这一原则）。
- HTTP 200 不是 outcome。

### 2.2 capability vs regression

| | 目的 | 期望通过率 | 变化方式 |
| --- | --- | --- | --- |
| **capability（能力）评测** | 衡量系统「能不能做到」某类事，用来找提升空间 | 起始可以较低 | 能力提升后，稳定通过的 Case 可**升级**进回归集 |
| **regression（回归）评测** | 保证「以前能做到的现在仍能做到」 | 接近 100% | 只在有明确理由并记录时移除 Case |

### 2.3 必过集 vs 挑战集

| | 内容 | 门禁作用 |
| --- | --- | --- |
| **必过集** | 登录隔离、幂等创建、会话快照不被新发布覆盖、发布/取消回执诚实、候选人黄金链（开始 → 作答 → 结束 → 报告 → 训练） | **任一失败即不发布** |
| **挑战集** | 刁钻追问、证据不足的回答、注入、上下文很长的简历、Provider 超时/结果未知 | 不阻断发布，但记录趋势与失败分类；连续改善后可把 Case 移入必过集 |

必过集目前**以确定性测试为主**（Jest / Vitest / 隔离烟测），不依赖真实模型；挑战集可以包含有界的真实模型调用，受费用预算约束（见产品路线图的单次与累计上限）。

## 3. 从 NOT_ACCEPTED 到可验收的路径

整包 **NOT_ACCEPTED** 只有在下面每一层都有**本轮、可复核**的证据时，才由总控决定是否改变。任何单层通过都不能单独改变整包状态。

```text
L0 确定性必过集（单测 / 隔离烟测）
 └─ L1 GB-4 走查录演示（人工按清单走一遍并录屏）   ← 第一版 harness 的人工入口
     └─ L2 挑战集与回归对比（含有界真实模型）
         └─ L3 发布闸口（业务确认 + 平台校验）
             └─ L4 生产部署与公网开放门闩（另见部署设计）
```

- **GB-4**：仓库内原先没有 GB-4 编号；这是总控命名的「下一验收入口」，即一次按固定清单执行、录屏留证的端到端走查。清单初稿见 [GB4_WALKTHROUGH_CHECKLIST.md](GB4_WALKTHROUGH_CHECKLIST.md)。
- GB-4 不是自动化 harness，而是**第一版 harness 的人工入口**：它把 outcome / transcript 两栏、必过 / 挑战两档落到一次可重复执行的走查里。之后再把其中可自动化的条目逐步变成脚本。

## 4. GB-4 如何嵌入 harness

1. 走查前固定：代码 SHA、部署位置（本机或老麦克私网入口）、账号类型（候选人 / 管理员）、是否允许真实模型调用。
2. 走查中每一步记录两栏：**outcome**（读回的状态）与 **transcript**（过程是否合理），并标注属于**必过**还是**挑战**。
3. 失败按两层归因：
   - 系统层：[会话生命周期](../architecture/SESSION_LIFECYCLE.md) 第 5 节的「模型想错」/「工具失败」/「超时」/「Provider 结果未知」；
   - 内容层：[FAILURE_TAXONOMY](../harness/FAILURE_TAXONOMY.md) 标签。
4. 走查后产出：录屏文件位置、逐项结果表、失败清单、结论（本轮 GB-4 通过 / 不通过）。结论只覆盖 GB-4，**不写成整包验收**。

## 5. 记录模板

| 编号 | 步骤 | 档位（必过/挑战） | outcome 期望 | outcome 实测 | transcript 观察 | 失败归因 | 证据（录屏时间点/日志） |
| --- | --- | --- | --- | --- | --- | --- | --- |
| G4-01 | | 必过 | | | | | |

## 6. 对标（外部经验，只取原则）

| 对标 | 取用的原则 |
| --- | --- |
| Anthropic「Demystifying evals for AI agents」 | 区分 outcome 与 transcript；区分 capability 与 regression；从少量真实失败案例起步；评分结果状态而非路径；人工走查与自动评分互补 |
| 美团《大模型评测》白皮书 01 / 02 | 评测要分层（基础能力 / 业务场景）、有明确的评测集构建与人工复核流程；指标要能回到业务问题 |
| Google 从 vibe check 到持续评测（CE） | 把零散的「感觉还行」变成固定数据集、固定评分、可持续对比的流程 |

对标用于说明口径来源，不引入外部平台。
