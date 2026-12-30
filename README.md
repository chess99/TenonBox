<p align="center">
  <img src="./public/tenon.svg" width="80" height="84" alt="" />
</p>
<h1 align="center">TenonBox 榫盒</h1>

**面向独立开发者和 AI 编程的开源 SaaS 启动模板。**

克隆后即可运行一套双语应用。首页演示图片压缩，访客在浏览器里免费处理图片，登录后可用积分保存跨设备预设。把示例换成自己的业务，继续使用账户、支付、订阅、积分和管理后台。项目基于 TanStack Start、React 和 TypeScript，采用 [Apache-2.0 许可](LICENSE)。

[项目官网](https://tenonbox.cearl.cc/) · [模板预览](https://tenonbox.cearl.cc/#preview) · [上手指南](https://tenonbox.cearl.cc/guide/) · [本机启动](#本机启动) · [定制产品](#定制产品) · [验证与部署](#验证与部署) · [接收上游修复](#接收上游修复) · [架构导览](ARCHITECTURE.md) · [参与贡献](CONTRIBUTING.md)

![TenonBox 默认示例的中文首页，支持拖动比较压缩前后的图片](docs/images/home.webp)

更多界面请看[手机压缩工具](docs/images/compress.png)、[英文暗色账户页](docs/images/account.png)和[管理后台](docs/images/admin.png)。截图来自本机沙盒，后台数据为合成示例。

## 本机启动

使用 Node.js 22.22+（22 LTS）或 24.12+ 和 npm。已 Fork 的项目请替换为自己的仓库地址。

```sh
git clone https://github.com/chess99/TenonBox.git my-saas
cd my-saas
npm ci
npm run dev
```

打开[中文首页](http://127.0.0.1:5173/zh/)或[英文首页](http://127.0.0.1:5173/)。默认沙盒使用本机 SQLite，数据在 `.data/sandbox`。首位注册用户拥有[后台管理权限](http://127.0.0.1:5173/zh/admin)。沙盒模拟邮件、付款和模型服务，无需外部账号。开发服务器只供本机使用。

如果打算公开部署自己的产品，先阅读[安全说明](SECURITY.md)。当前稳定版为 [v0.5.0](https://github.com/chess99/TenonBox/releases/tag/v0.5.0)。版本变化见[变更记录](CHANGELOG.md)。

## 定制产品

先从 [src/site](src/site) 改起。这里放可直接替换的首页、定价、示例工具和产品文案。先看[替换示例的文件清单](docs/product.md#换掉图片工具)，首个业务写入可以对照[云端导出预设](docs/product.md#示例业务)和[配套测试](src/platform/project.test.ts)。

| 想改什么 | 从哪里开始 |
| --- | --- |
| 品牌与首页 | [src/product.json](src/product.json) 设置 `brand` 和 `brandZh`，修改 [Home.tsx](src/site/Home.tsx) 和 [content.ts](src/site/content.ts) |
| 图标与分享图 | 替换 [tenon.svg](public/tenon.svg) 和 [social.svg](public/social.svg)，参见[品牌素材](docs/ui.md#品牌素材) |
| 定价与赠点 | [catalog.ts](src/site/catalog.ts) 提供新站初始报价和注册赠点，[Pricing.tsx](src/site/Pricing.tsx) 负责展示。已有站点在后台调整 |
| 业务开关 | 编辑 `features`。例如只做付费会员和客服，保留 `["billing", "support"]`。运行 `npm run doctor` 检查依赖 |
| 页面与内容 | [src/routes](src/routes) 是文件路由，[src/documents](src/documents) 放双语文档，[journal.json](src/site/journal.json) 提供博客的营销区块和案例内容 |
| 业务与数据 | 在 [src/modules](src/modules) 直接改业务。新增操作、表和权限可参照[评价模块示例](docs/product.md#自有业务模块) |
| 样式 | 编辑 [globals.css](src/styles/globals.css)，复用 [UI 组件](src/components/ui) |

仓库默认只启用内置计费。选择博客、客服、AI、推广、投稿、兑换码或机器访问时，按[功能开关](docs/product.md#功能开关)添加对应项。修改 `features` 后重启开发服务或重新构建。停用功能会保留源码、依赖和历史数据。`src/product.json` 随前端公开，密钥请放在服务端。详见[产品配置与业务开发](docs/product.md)。

使用 AI 编程时，可以从[立项和首跑指南](skills/tenon-project-kickoff/SKILL.md)开始，结合[开发约定](AGENTS.md)实现和验证自己的业务。

## 验证与部署

1. 打开[图片压缩](http://127.0.0.1:5173/zh/compress?sample=coast)，调整画质后下载，图片留在浏览器中。
2. 注册后回到压缩页，新建一个云端预设。按示例配置，新账户的 30 积分会变为 20。
3. 在[定价页](http://127.0.0.1:5173/zh/pricing)购买一次 Spark，确认模拟付款。核对[订单](http://127.0.0.1:5173/zh/settings/payments)和[积分](http://127.0.0.1:5173/zh/settings/credits)，余额应为 120。后台全额退回这笔未使用的订单后，余额应回到 20。

运行自动化验收前，先用 `npx playwright install chromium` 安装浏览器，或按[验证手册](docs/testing.md#本机验收)指定本机 Chrome。

```sh
npm run check:docs
npm run check:arch
npm run typecheck
npm test
npm run build
npm run build:worker
npm run test:e2e
```

用 `npm run test:domain` 快速验证纯业务逻辑，维护模板时用 `npm run verify:all` 在隔离副本覆盖全部内置功能。

### 选择上线方式

| 场景 | 推荐组合 | 上线前在本机做什么 |
| --- | --- | --- |
| 单机试用 | Node + SQLite | 直接运行开发服务，无需环境文件 |
| 独立收费产品、多个实例 | Node 或 Docker + PostgreSQL | 按 [.env.example](.env.example) 配置生产环境，执行 `npm run doctor -- --production`，先迁移再启动 |
| 边缘工具站 | Workers + D1 | 用 `npm run worker:dev` 本机体验，运行 `npm run worker:dry-run` 构建并检查本地发布包。正式环境单独设置绑定、Secrets 和数据库 |

Node 还支持单机持久化 SQLite 与 Turso。已有 PostgreSQL 的站点可通过 Hyperdrive 连接 Worker。选定一种组合后，按[部署指南](docs/deployment.md)和[配置检查](docs/operations.md)完成迁移、备份和联调。生产使用独立数据库并关闭沙盒。外部服务依照各自条款计费。

## 接收上游修复

详细流程见[升级与回退](UPGRADING.md)。用自己的 Git 仓库管理业务。需要同步修复时，可以把原仓库设为 `upstream`，查看提交后拣选需要的改动。直接克隆的项目可先用 `git remote rename origin upstream`，再把自己的仓库设为 `origin`。Fork 项目可用 `git remote add upstream https://github.com/chess99/TenonBox.git`。

```sh
git fetch upstream
git log --oneline HEAD..upstream/main
```

用 `git show <commit>` 检查关联提交、环境变量和数据迁移，再用 `git cherry-pick <commit>` 应用所需的修复。更新依赖后执行 `npm ci`。涉及表结构时先备份，在独立环境执行 `npm run db -- status` 和 `npm run db -- migrate --dry-run`，按[数据库指南](docs/databases.md#版本化迁移)验证迁移与恢复。

## 内置能力

| 能力 | 使用方式 |
| --- | --- |
| 交易与积分 | 服务端确定价格。任务先预占积分，成功后结算，失败后按原批次释放。支持退款追缴、积分到期和订阅续费。需要签发兑换码时增加 `redeem` |
| 站点运营 | 在后台管理用户、处理工单、发布文章、审核投稿和查看转化统计。推广提现由管理员在线下打款后确认 |
| API 与 MCP | 为令牌选择操作范围，通过 `/api/operations` 查询可用操作。REST、OpenAPI 和 MCP 共用操作定义。敏感操作可预览，需要审批的请求由人复核后按当前权限执行 |

## 工程指南

| 任务 | 入口 |
| --- | --- |
| 编辑内容、案例、统计与客服 | [站点配置](docs/content.md) |
| 为产品增加一种业务操作 | [接口约定](docs/contract.md)、[业务模型](docs/domain.md) |
| 配置邮箱验证码、Google 和 GitHub 登录 | [认证与恢复](docs/identity.md) |
| 连接 Cloudflare Email 与 R2 | [授权、测试与存储迁移](docs/cloudflare-connect.md) |
| 配置身份、令牌、审计与通知 | [平台手册](docs/platform.md)、[权限组](docs/roles.md)、[凭据管理](docs/settings.md) |
| 维护套餐、赠送会员和设定佣金 | [交易规则](docs/commerce.md) |
| 接入支付、模型和对象存储 | [服务商说明](docs/providers.md)、[支付宝与微信支付](docs/domestic.md) |
| 构建、备份及部署 | [部署指南](docs/deployment.md)、[数据库与加密快照](docs/databases.md) |
| 本地自动验收与 CI | [验证手册](docs/testing.md) |
| 使用编程助手扩展项目 | [开发约定](AGENTS.md) |
| 发布开源版本 | [发布核对清单](docs/release.md)、[安全报告](SECURITY.md)、[贡献指南](CONTRIBUTING.md) |
| 维护 TenonBox 官网 | [独立静态站点](website/README.md) |
| 评估新功能是否适合模板 | [功能取舍标准](CONTRIBUTING.md#功能取舍) |
