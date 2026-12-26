<p align="center">
  <img src="./public/tenon.svg" width="80" height="84" alt="" />
</p>
<h1 align="center">TenonBox 榫盒</h1>

**一套为独立开发者和 AI 编程设计的开源 SaaS 启动模板，让开发者专注于自己的产品，在一天内完成从想法到上线。**

克隆仓库即可在同一份源码上迭代。换掉示例首页，接入自己的核心功能，复用账户、支付、订阅、积分和管理后台。项目基于 TanStack Start、React 和 TypeScript，采用 [Apache-2.0 许可](LICENSE)。

[本机启动](#本机启动) · [定制产品](#定制产品) · [验证与部署](#验证与部署) · [接收上游修复](#接收上游修复) · [设计哲学与上线目标](DESIGN-PHILOSOPHY.md)

## 本机启动

使用 Node.js 22.22+（22 LTS）或 24.12+ 和 npm。已 Fork 的项目请替换为自己的仓库地址。

```sh
git clone https://github.com/chess99/TenonBox.git my-saas
cd my-saas
npm ci
npm run dev
```

打开[中文首页](http://127.0.0.1:5173/zh/)或[英文首页](http://127.0.0.1:5173/)。默认沙盒使用本机 SQLite，数据在 `.data/sandbox`。首位注册用户拥有[后台管理权限](http://127.0.0.1:5173/zh/admin)。沙盒模拟邮件、付款和模型服务，无需外部账号。开发服务器只供本机使用。

## 定制产品

先确定访客打开网站后要完成的第一个动作，再决定保留哪些功能。例如，做一个付费图片压缩站，可以把首页换成上传区，在自己的业务代码里处理图片，复用现有的注册、会员和收款流程。

| 想改什么 | 从哪里开始 |
| --- | --- |
| 品牌与首页 | [src/product.json](src/product.json) 设置 `brand`、`brandZh`、`home`。默认首页是 [Launch.tsx](src/ui/Launch.tsx)，可直接替换组件 |
| 图标与分享图 | 替换 [tenon.svg](public/tenon.svg) 和 [social.svg](public/social.svg)，参见[品牌素材](docs/ui.md#品牌素材) |
| 业务开关 | 编辑 `features`。例如只做付费会员和客服，保留 `["billing", "support"]`。运行 `npm run doctor` 检查依赖 |
| 页面与内容 | [src/routes](src/routes) 是文件路由，[src/documents](src/documents) 放双语文档，[site.json](src/ui/site.json) 提供示例内容 |
| 业务与数据 | 在 [src/modules](src/modules) 直接改业务。新增操作、表和权限可参照[评价模块示例](docs/product.md#自有业务模块) |
| 样式 | 编辑 [globals.css](src/styles/globals.css)，复用 [UI 组件](src/components/ui) |

仓库默认开启全部内置模块，方便体验。修改 `features` 后重启开发服务或重新构建。停用功能会保留源码、依赖和历史数据。`src/product.json` 随前端公开，密钥请放在服务端。详见[产品配置与业务开发](docs/product.md)。

使用 AI 编程时，可以从[立项和首跑指南](skills/tenon-project-kickoff/SKILL.md)开始，结合[开发约定](AGENTS.md)实现和验证自己的业务。

## 验证与部署

默认配置下，可以用[创作台](http://127.0.0.1:5173/zh/create)体验一次沙盒交易。新账户有 30 点，生成一张海报后剩 26 点。在[定价页](http://127.0.0.1:5173/zh/pricing)购买 Spark 后，余额变为 126 点。在后台全额退款后，余额应回到 26 点。

运行自动化验收前，先用 `npx playwright install chromium` 安装浏览器，或按[验证手册](docs/testing.md#本机验收)指定本机 Chrome。

```sh
npm run check:arch
npm run typecheck
npm test
npm run build
npm run build:worker
npm run test:e2e
```

Node/Docker 使用 Nitro，构建后执行 `npm start`。Cloudflare Workers 可用 `npm run worker:dev` 在本机预览。上线前按[部署指南](docs/deployment.md)和[配置检查](docs/operations.md)准备独立的生产数据库、关闭沙盒，并核验所用的外部服务。外部服务依照各自条款计费。

## 接收上游修复

用自己的 Git 仓库管理业务。需要同步修复时，可以把原仓库设为 `upstream`，查看提交后拣选需要的改动。直接克隆的项目可先用 `git remote rename origin upstream`，再把自己的仓库设为 `origin`。Fork 项目可用 `git remote add upstream https://github.com/chess99/TenonBox.git`。

```sh
git fetch upstream
git log --oneline HEAD..upstream/main
```

用 `git show <commit>` 检查关联提交、环境变量和数据迁移，再用 `git cherry-pick <commit>` 应用所需的修复。更新依赖后执行 `npm ci`。涉及表结构时先备份，在独立环境执行 `npm run db -- status` 和 `npm run db -- migrate --dry-run`，按[数据库指南](docs/databases.md#版本化迁移)验证迁移与恢复。

## 内置能力

| 能力 | 使用方式 |
| --- | --- |
| 交易与积分 | 服务端确定价格。任务先预占积分，成功后结算，失败后按原批次释放。支持退款追缴、积分到期、订阅续费和兑换码 |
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
| 评估新功能是否适合模板 | [功能取舍标准](DESIGN-PHILOSOPHY.md#如何决定下一项功能) |
