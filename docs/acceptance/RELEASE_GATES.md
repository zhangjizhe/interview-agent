# 发布闸口（产品级）

- 日期：2026-12-08（Asia/Shanghai）
- 基线 tip：`668bb7195e9b1d543158b75af6a204438e8e1eb9`
- 整包仍 **NOT_ACCEPTED**。
- 工程细则仍以 [docs/harness/RELEASE_GATE.md](../harness/RELEASE_GATE.md) 与 [TRUST_RELEASE_GATE_2026-12-02.md](TRUST_RELEASE_GATE_2026-12-02.md) 为准；本文给产品/多 Agent 统一口径。

## 1. 业务确认 ≠ 平台校验

| 层级 | 谁做 | 做什么 | 不能替代 |
| --- | --- | --- | --- |
| 业务确认 | 负责人/走查 | 产品意图、文案、演示是否「看起来对」 | 不能代替自动化闸口 |
| 平台校验 | CI / harness / 回执核验 | 测试、证据指纹、发布/取消回执、权限、幂等 | 不能被口头「确认可发」跳过 |

对标：美团 AIDE「人机协同但平台闸口独立」；MS enterprise release check「令人信服的回答是工程起点不是终点」。

## 2. 发布 / 取消 / 幂等

1. 发布前：相关单测/集成/typecheck；数据集与对比证据；质量/安全阈值或显式人工批准记录；成本/延迟可接受；失败已分类。
2. 取消：必须有可核验回执（#92）；UI 用 alert 暴露取消/错误（#95）；操作写入 LabOperationLog（#94）。
3. 幂等：带操作键的写操作重复提交保持同一结果；无键的旧客户端路径仍属已知缺口，本迭代若改必须写进 ITERATION_SCOPE。
4. 登录隔离：Lab `ADMIN` 与候选人站隔离；候选人 nginx 对 `/api/agent-lab` 404；跨站不得共用可提权 cookie 路径。

## 3. 产品红线

- **不做**隐身/实时作弊助手（与 README「这不是什么」一致）。
- 发布证据中不得把「未知费用」写成 0。
- 整包未到验收标准前：**不对公网扩大 Lab 写权限**；面试站公网开放须满足部署门闩（见 PRODUCTION_DEPLOY_OLD_MAC）。

## 4. 决策结果

沿用 harness：`APPROVE` / `NEEDS_REVIEW` / `REJECT`。整包当前默认视为未批准交付。
