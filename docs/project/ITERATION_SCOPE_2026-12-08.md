# 本迭代范围 · 2026-12-08

- 基线 tip：`668bb7195e9b1d543158b75af6a204438e8e1eb9`
- 工作区：`interview-agent-docs-sync` / 分支 `docs/agent-engineering-sync-2026-12-08`
- 整包状态：**NOT_ACCEPTED**

## 本迭代（Phase 0→1→2）

### Phase 0（设计，本 PR）
- [x] 薄编排 THIN_ORCHESTRATION
- [x] 会话生命周期 SESSION_LIFECYCLE（含旧面试不可恢复目标态）
- [x] 评测 EVAL_HARNESS + GB4 清单
- [x] 发布闸 RELEASE_GATES
- [x] UX_STATES
- [x] 老麦克部署设计 PRODUCTION_DEPLOY_OLD_MAC
- [x] README 索引与暂缓清单
- [x] Obsidian 项目笔记同步

### Phase 1（按设计改代码，设计自检全勾后开工）
- 旧面试恢复：API/UI 明确 `UNRECOVERABLE_LEGACY` 文案与新开引导
- 关键态：核对加载 status vs 取消/错误 alert 与文案一致
- 失败分类：在关键错误路径区分模型错 vs 工具/超时（最小可观测字段或文案）
- GB-4 清单所需的夹具或说明补齐（纯文档可先，代码只补缺口）
- 不做无关重构

### Phase 2（部署）
- 按 PRODUCTION_DEPLOY_OLD_MAC 与 Obsidian 老麦克流程部署本迭代 tip
- 冒烟 + 回滚预案；密钥不入库

## 非本迭代（暂缓）

- 多 Agent Swarm / 百子 Agent
- 云托管全家桶（Foundry / Bedrock 等）
- Agentic RAG 大改
- 批量迁移历史无 ApplicationRun 面试
- 视觉大改版、支付/订阅

## 设计自检表（全部勾选即可开工 Phase 1）

- [x] A 产品边界写清（正规练习；非隐身作弊）
- [x] B 薄编排与模式路由写清
- [x] C 会话生命周期对齐 #91–#95 且旧面试目标态写清
- [x] D 评测口径与 GB-4 入口写清
- [x] E 发布闸：业务确认≠平台校验；幂等/取消/登录隔离
- [x] F UX 关键态写清
- [x] G 部署门闩与回滚写清
- [x] H 暂缓清单写清
- [x] Obsidian 已追加同步
- [x] 本文件「本迭代/非本迭代」与上面一致

> 规则：上表人工核对全部勾选后，**不必空等审批**，直接进入 Phase 1。
