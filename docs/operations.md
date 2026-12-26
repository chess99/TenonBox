# 配置检查与站点状态

开发时运行 `npm run doctor` 检查 Node、依赖和产品配置。默认检查 Node。Worker 目标另读根目录的 `wrangler.jsonc`，只检查当前项目部署脚本使用的顶层配置。

| 命令 | 用途 |
| --- | --- |
| `npm run doctor` | 本机开发，不需要商户、邮件或生产数据库 |
| `npm run doctor -- --target worker` | 本地 Worker 绑定、Node 兼容模式和定时任务，可用占位 D1 编号 |
| `npm run doctor -- --target node --production` | 检查 Node 的正式配置，数据库只能来自 Node 环境变量 |
| `npm run doctor -- --target worker --production` | 检查 Worker 的正式配置，须有有效的 DB 或 HYPERDRIVE 绑定，拒绝占位编号 |
| `node scripts/doctor.mjs --target node --production --json` | 供 CI 解析单行 JSON，包含检查目标、数据库类型和各项结果 |

退出码 0 表示所选检查通过，2 表示有未满足的条件，1 表示参数或配置文件无法解析。诊断不自动加载环境文件。使用平台注入的变量或按[部署指南](deployment.md)显式加载本地私有文件。

## 上线自查范围

诊断只读取本地配置，输出不会包含密钥值。它不会登录数据库、读取托管平台的 Secrets 或向第三方发送请求。Worker 校验时，顶层 `vars` 覆盖本地同名环境变量，机密值应保存在 Workers Secrets。只在远端设置了密钥时，本机缺少相关变量会报告未满足，请在有权限的私密环境中核验。

- 生产环境须提供独立、高熵的 `BETTER_AUTH_SECRET`，诊断只检查长度。配置第三方登录时，Google、GitHub 的客户端 ID 和密钥应分别成对提供。邮件检查支持 Resend、Cloudflare Email REST 和 Worker 的 EMAIL 绑定。实际投递和收件人范围需要实测。
- Node 识别 PostgreSQL、Turso 连接串或明确指定的持久化目录。Worker 根据绑定选择 D1 或 Hyperdrive。为内容和私密工单配置 R2 时需分桶。地址检查无法证明数据库可连接、目录可写、证书受信、桶的访问权限或迁移状态正确。
- 计费模块需要至少一组可用的服务变量。可选 Stripe、Creem、PayPal，也可单独选择支付宝或微信支付。人民币价格可在后台套餐或 `CNY_PRICES` 设置，诊断不核对具体报价。测试支付模式不通过上线检查。
- 模型模块需要至少一个已配置的模型服务。OpenAI、Gemini 可以只启用文本。Replicate 需指定至少一个媒体版本并配置结果存储。fal 和 Kie 也要求结果存储。检查不会验证模型权限、费用、商户审核、媒体地址或对象存储读写。
- 启用 [后台凭据管理](settings.md) 后会检查开关值与主密钥格式，无法验证口令是否匹配已有密文。仅保存在数据库中的凭据会标为未验证，相关检查返回失败及退出码 2。请再通过已部署服务的配置状态与受控联调完成核验。

## 查一个已部署站点

在目标站点启用 `agents`，创建只含 `site.health` 的短期 Agent 令牌，令牌持有人须是管理员或已获该项授权的运营员。以别名 `studio` 为例，在本机分别设置 `TENON_SITE_STUDIO_URL`（完整 HTTPS 源地址，本机可用 HTTP）和 `TENON_SITE_STUDIO_TOKEN`。不要将令牌放进命令行、仓库或公开日志。

```sh
npm run site:status -- studio --json
```

在 [暂停接收新订单](commerce.md#暂停接收新订单) 期间，额外列出 `sales` 下的 `pendingOrders`、`activeSubscriptions`、`refundsToReview`、`pendingTasks` 和 `pendingApprovals`。CLI 只接收非负整数。

输出包含选中的站点、环境、检查时间、当前通知待发/失败数，以及启用 AI 时的等待数、延迟检查数、保存待核实数和过去 24 小时失败数。`attention` 表示有待排查项，不代表站点宕机。延迟检查（超过 3 分钟）先检查进程或 Cron 和服务配置。存储待核实请查原任务和对象存储，不要重新提交生成。该命令不检测外部服务是否在线，不修改配置、不重试投递，也不接收任意操作名、地址或 Token 参数。每个别名使用独立令牌。
