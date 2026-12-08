# 安全

小面训练是开源面试练习软件，整包仍是 NOT_ACCEPTED。这里没有付费漏洞奖励，也没有生产安全 SLA。报告时写明提交哈希、影响和复现所需的非敏感条件。

## 如何报告

优先使用 GitHub 私人安全通告：

https://github.com/zhangjizhe/interview-agent/security/advisories/new

无法使用私人通告时，可以开 issue，但只能描述影响、相关提交和复现所需的非敏感条件。不要在 issue、Pull Request、提交、日志或截图里粘贴：

- `.env`、API 密钥、SMTP 口令、`JWT_SECRET`、`AUTH_EMAIL_OTP_SECRET`、数据库口令、`METRICS_TOKEN`
- 访问令牌、刷新令牌、邮箱验证码
- 数据库转储、简历、面试原文或真实用户数据

如果你已经把密钥贴到公开位置，请先在对应服务里作废该密钥，再继续讨论。

## 产品边界

本仓库不是监考或反作弊产品。缺少「识别作弊」不是漏洞。真实面试中的实时答案、隐身浮层和规避桌面共享不在功能范围内，这类请求不会被实现。

候选人只能读取自己的使用量。管理接口要求 `ADMIN`。候选人站点不代理 `/api/agent-lab`。

## 自托管边界

默认 Compose 把端口绑在 `127.0.0.1`，没有 TLS，数据库示例口令只适合本机。把这些端口暴露到网络上，同时继续使用示例口令或空的 `JWT_SECRET`，是不安全的部署。Compose 的 API 以 `NODE_ENV=production` 运行，但整套编排仍不是生产环境。

`deploy/edge/nginx-https.example.conf` 不是默认启动配置。它要求把证书放到 `/etc/interview-edge/tls/`，并把 80 端口重定向到 HTTPS。仓库里的检查只验证这份示例和一张临时回环证书，不能当成 `interview.zhezone.cn` 或整包已经启用 HTTPS。

注册、找回密码和修改密码依赖部署者自己的 SMTP。邮件密钥短于 32 字符，或 SMTP 主机、端口、发件人缺失时，发信会失败关闭。邮箱已验证后的普通登录由密码签发会话。不要把验证码或令牌写进日志。

Redis 里的 `auth:*` 保存会话吊销和验证码状态。不要为了「修好登录」执行 `FLUSHALL` 或 `FLUSHDB`。

依赖审计里的已知项必须单独审查。不要在 Pull Request 里加入审计豁免来掩盖通告。审计通过也不等于零漏洞或第三方渗透测试。

本文件不覆盖部署者自己的模型账号、邮箱服务和服务器。那些凭据由部署者保管和轮换。
