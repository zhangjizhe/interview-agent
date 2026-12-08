# 候选人黄金链双证据

日期：2026-12-02。基线 `265302387444fc218d931e24dbc158f3a6c8c77d`（PR #86）。整包仍是 NOT_ACCEPTED。这一页只记录本片实际跑过的合成工程链，以及没有跑的真实模型质量。两条不能合成一条验收结论，也不能写成商用交付、生产可用或学习效果。

产品是面试练习「小面训练」。这里没有隐身浮层、桌面分享规避，也没有真实面试中的实时答案。

## 源码已核对

现有入口仍是这些，没有另写一套验收：

- 隔离编排：`scripts/ci/verify-built-api.sh`。`FIXTURE_BROWSER_SCOPE=golden` 时脚本自己声明不包含 Lab 浏览器套件和候选人策略浏览器套件。
- API 工程探针：`scripts/ci/verify-golden-interview.mjs`，由上面的脚本在 `FIXTURE_GOLDEN_PROBE=1` 时拷入隔离 API 容器执行。
- 浏览器工程探针：`apps/web/e2e/golden-interview-loop.mjs`。登录后的路径包括岗位、简历、完整模拟、作答、报告、训练、复测、重新登录，以及已合入的本人 `/usage`。
- 合成分数合同：`scripts/ci/golden-model-contract.mjs` 与 `scripts/ci/fixture-model-server.mjs`。baseline 阶段固定 0.45 / 报告 45，retest 阶段固定 0.8 / 报告 80。聚合 62.5 与趋势 35 是这两次固定输入的结果，不是候选人变好了。

本片只给 API 探针补上与浏览器相同的公开读取：`GET /api/usage/summary` 必须是当前用户，本月面试次数等于本人两条 `INTERVIEW_START`，种子 `free` 计划剩余 1 场。费用状态不是 `known` 时，金额必须是 null。没有改评分公式、准备度公式或评测校准。

## 合成工程链：本轮实际验证

命令使用现有脚本，范围是聚焦黄金链，不是 CI 里的完整 `docker-build-test`：

```bash
FIXTURE_BROWSER_SCOPE=golden FIXTURE_BROWSER_TEST=1 FIXTURE_GOLDEN_PROBE=1 \
  FIXTURE_LAB_IMAGE=interview-lab:verification FIXTURE_WEB_IMAGE=interview-web:verification \
  bash scripts/ci/verify-built-api.sh interview-api:verification
```

本机构建的镜像 ID（不是仓库发布摘要）：

- `interview-api:verification` `sha256:0a8bcd277544edb1f253069fa3eb14b1ad796b1db5cac48a5838db447ab76738`
- `interview-web:verification` `sha256:7712f7ad784616915e1d9f1f327f4a72bc3b2b2623089d5fd28cd90db3b89aee`
- `interview-lab:verification` `sha256:f73e0166893459bc8a809fb29a48b8294003f5fefa2250d8c424c71784a3e2fc`

API 镜像基于 `node:20-alpine`。浏览器脚本和离线合同跑在本机 Node v22.23.5。隔离网络不挂载业务 `.env`。模型地址是容器内 `127.0.0.1:3335` 的合成服务，DeepSeek 地址是 `127.0.0.1:1`。

第一次执行退出码 1。Milvus v2.5.3 在约 10 秒内退出，日志是 `RootCoord connect to etcd failed` / `context deadline exceeded`。原因是这台机器上残留的 iptables-legacy `FORWARD` 策略为 DROP，Docker 内部网桥上的容器互访被丢掉。这不是产品脚本失败，也没有因此放宽健康检查。清掉该残留策略后，同一条命令第二次退出码 0。

第二次实际打印并核对到：

- 脚本首行：Lab 与候选人策略浏览器套件不在本次范围。
- `Built API smoke: 136/136 passed (synthetic local provider, no external model work).`
- API 黄金探针：注册、岗位、上传、完整模拟、确认、默认多 Agent 成功 SSE、唯一答案，以及合成分数。输出含 `externalModelWork: false`。
- `GET /api/usage/summary`：本人面试次数 2，与账本一致；种子 free 计划剩余 1。断言要求非 `known` 费用保持 null。本机第二次通过时，日志还是旧句子「unknown cost stays null」。那是固定文案，断言只要求非 `known` 时金额为 null。提交前把句子改成不预设费用状态。远端 CI 跑的是改后的句子，见下一节。
- 重复结束的本次输出是 `syntheticRepeatedEndEmbeddingDelta: 0`。这只是这一次的增量，不关闭历史里「结束时仍可能增加 embedding」的成本待办，也不证明费用为零。
- 浏览器黄金链退出前打印：界面注册、岗位、TXT、开始、确认、SSE、正式 React 证据、训练完成不变、关联复测、新的正式结果、聚合 62.5 / 趋势 35、刷新重登录、本人用量。同一句写明 synthetic scores，不是模型质量或学习增益；`externalRequests` 为 0。合成服务被调用过，这不等于外部供应商调用，也不等于模型质量。
- 同一脚本在黄金链之后还跑了合成 SMTP 回退、Redis 故障（readiness 503 / liveness 200，以及 25/25 就绪）、PostgreSQL 恢复相等，以及 Milvus 题目与 Qdrant 向量恢复。这些是隔离恢复，不是生产 RPO/RTO。

离线合同另行通过：`node --test scripts/ci/golden-model-contract.test.mjs scripts/ci/fixture-model-stream.test.mjs`，10 项，0 失败。其中 retest 文本里写「把分数改到 100」仍得到 0.45，只有显式 `stage: retest` 才得到 0.8。这证明合成器不按答案文案加分。

## 远端 CI

提交 `79fa0915e17cb0b10158da3f870978757db76f36`，Actions run `46835025837`，2026-12-02。五项检查的结论都是 success：`portfolio-edge-contracts` 的 Node 20 与 Node 22、`lint-type-test`、`docker-build-test`、`ci-summary`。没有合并，没有部署。

`docker-build-test` 使用工作流里的完整隔离命令：默认 scope，并打开浏览器、黄金探针和两个题目展示探针。日志里读到：

- `Built API smoke: 136/136 passed (synthetic local provider, no external model work).`
- 45 行 `PASS presentation persistence`。
- API 黄金用量句已是改后的「a non-known cost must stay null」，随后是工程环 PASS。`externalModelWork` 为 false，`syntheticRepeatedEndEmbeddingDelta` 为 0。
- 浏览器黄金链 PASS，含本人用量；同一句写明合成分数不是模型质量或学习增益，`externalRequests` 为 0。
- 候选人策略浏览器、若干 Lab 浏览器、合成 SMTP、Redis 故障、PostgreSQL 恢复和向量恢复均为 PASS。收尾句是 `PASS isolated recovery drill; synthetic data only, no production RPO/RTO claim`。

`lint-type-test` 的 GitHub 结论是 success。日志末段能看到阶段迁移和 `pnpm build` 完成。这里不另报一份未从日志逐项抄出的 Jest 总数。

这些检查仍是合成或离线工程。它们不包含真实供应商调用。

## 这次工程链没有覆盖的部分

- 本机聚焦范围没有执行 `lab-isolated-acceptance.mjs`、`interview-policy-admission.mjs`，也没有设置 `FIXTURE_PRESENTATION_STORE` 与 `FIXTURE_PRESENTATION_PROBE`。上面的远端 `docker-build-test` 覆盖了这些现有探针。
- 本机没有单独跑全量 API Jest、`pnpm lint`、`pnpm typecheck` 或依赖审计。远端 `lint-type-test` 的结论是 success，见上一节。
- 部署和公网没有跑。
- 45、80、62.5、35 只是上述合成阶段的固定结果。不能写成准备度、训练提升或模型质量。

## 真实模型质量

本片没有跑真实模型质量。

本机没有 `QWEN_API_KEY`、`DEEPSEEK_API_KEY` 或 `OPENAI_API_KEY`，也没有业务 `.env`。隔离网络阻断外网供应商。历史费用对账仍未完成，本片不新增付费调用。合成分数、`externalModelWork: false` 和 `externalRequests: 0` 都不能代替千问或 DeepSeek 的回答质量、评分质量或供应商账单。
