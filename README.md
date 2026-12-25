<p align="center">
  <img src="./public/tenon.svg" width="80" height="84" alt="" />
</p>
<h1 align="center">TenonBox 榫盒</h1>

TenonBox 是一套基于 TypeScript 和 TanStack Start 的开源建站模板。用七种预设创建网站，按需组合账户、收款、积分、AI 创作、内容和运营工具。你可以先在本机跑通业务，再接入自己的服务。采用 [Apache-2.0 许可](LICENSE)。

[五分钟体验](#五分钟体验) · [创建产品](#创建产品) · [更换品牌](#更换品牌) · [部署指南](docs/deployment.md)

## 五分钟体验

使用 Node.js 22.22+（22 LTS）或 24.12+ 和 npm，打开仓库根目录。

```sh
npm ci
npm run dev
```

访问 [本机中文工作台](http://127.0.0.1:5173/zh/)。在默认的 Studio 预设里输入海报标题，选择风格和比例，注册后生成、下载 SVG。沙盒第一位注册用户同时拥有管理员权限。新账号获得 30 点，生成一张海报需要 4 点。购买一次 Spark 后可用积分应为 126 点，管理员全额退回这笔订单后剩余 26 点。

默认开发沙盒写入 `.data/sandbox`，显式设置 `TENON_DATA_DIR` 可改用独立目录。沙盒不需要外部账号。它以本地程序绘制海报、生成示例文案、WAV 乐句和 SVG 动画。登录验证、支付和模型服务在本机模拟。开发服务器和重置邮件预览仅供本机使用。

## 创建产品

从发行目录运行，输出到空目录。生成结果有独立源码、锁文件、升级指纹和部署配置。

```sh
node cli/tenonbox.mjs create ../my-studio --preset studio
cd ../my-studio
npm ci
node cli/tenonbox.mjs doctor
npm run dev
```

| 预设 | 默认入口 | 典型用途 |
| --- | --- | --- |
| launch | 品牌首页 | 会员与客户服务 |
| directory | 品牌首页 | 项目目录、内容与投稿 |
| studio | 创作台 | 图片、对话、音视频和创作记录 |
| saas | 定价页 | 收费应用、订阅、邀请返佣 |
| content | 博客 | 文章发布、付费收录、展示审核 |
| api | API 控制台 | 访问令牌、接口与计费 |
| minimal | 使用文档 | 以身份与管理能力为起点自建应用 |

只发布文章时，使用 `node cli/tenonbox.mjs create ../journal --preset content --without billing,showcase`，新库保留核心与文章模块，不安装计费和案例模块。需要创作功能时，`--with ai` 会一并安装计费模块。

生成项目只分发所选模块的业务代码、表定义、路由和依赖。各模块的实现、单测和装配入口集中在 `src/modules/<模块名>/`，页面路由在 `src/routes/`，浏览器测试在 `tests/`。`disable` 和 `enable` 切换已安装功能，`remove` 移除代码并保留旧库数据，`add --source` 从发行目录恢复。详见 [脚手架](docs/cli.md) 和 [模块依赖](docs/presets.md)。

## 更换品牌

创建项目时可指定品牌名和中文别名。脚手架会生成首字图标和带品牌名的分享图。

```sh
node cli/tenonbox.mjs create ../my-site --preset launch --brand "Field Notes" --brand-zh "野外手记"
```

| 文件 | 用途 |
| --- | --- |
| [产品配置](src/product.json) | `brand` 为品牌名，`brandZh` 为可选的中文别名 |
| [Logo](public/tenon.svg) | 导航、账号页面、对话空白页、浏览器标签和本文档共用的 SVG |
| [分享图](public/social.svg) | 链接预览使用的 1200 × 630 图片 |

已有项目可以直接替换这两个 SVG，再重新构建。修改站点名称不会重绘图片，升级时会保留已定制的素材。详见[品牌素材指南](docs/ui.md#品牌素材)。

## 升级已有项目

从 0.4.0 起，可选业务源码按模块集中存放。项目清单仍为格式 5，数据库结构版本仍为 2。**旧目录布局不支持原地升级。** 请在空目录重新生成项目，使用独立空库，按需迁入自有代码和数据。保留原项目与原库，详见[升级边界](docs/cli.md#升级)。

下列流程适用于采用新布局的项目。请把 `.tenonbox.json` 与 `.tenonbox-base/` 一同提交，后者保存三方合并所需的发行基线。新业务可通过[项目自有入口](docs/presets.md#自有业务模块)注册操作、表和界面。

从新发行目录运行 `node cli/tenonbox.mjs inspect --dir ../my-studio` 查看文件归属。升级会比较受管源码（`managed`）和生成配置（`generated`）的指纹。初始文件（`starter`）交给项目维护者定制，已有的品牌、首页和说明会保留。自建文件（`user`）不参与更新。

```sh
node cli/tenonbox.mjs upgrade check --dir ../my-studio
node cli/tenonbox.mjs upgrade plan --dir ../my-studio
node cli/tenonbox.mjs upgrade apply --dir ../my-studio
node cli/tenonbox.mjs upgrade verify --dir ../my-studio
```

先备份数据库。在生成项目中执行 `npm ci`，确认目标库和环境后用 `npm run db -- status` 和 `npm run db -- migrate --dry-run` 查看迁移计划。执行 `npm run db -- migrate` 后核对 `schema_migrations` 记录。生产 D1 先用 `npm run db -- d1-schema ../d1-schema.sql` 生成建库脚本，在部署前应用到目标绑定。生产请求只核验结构版本。详见[数据库维护](docs/databases.md#版本化迁移)。

## 框架与运行环境

所有预设共用 TanStack Start 文件路由。每个项目按安装清单生成独立的入口与 npm 锁文件。开发与构建需 Vite；生产服务由 Nitro 生成。Node/Docker 连接 SQLite 或 PostgreSQL，Cloudflare Workers 使用 D1。

- Node：`npm run build` 后执行 `npm start`。
- Workers：`npm run worker:dev` 构建 Worker 并启动本机预览，不部署。

参见 [Start 入口](docs/start.md) 和 [部署指南](docs/deployment.md)。

## 从创作到运营

- **交易与使用量**。商品价格由服务端确定，任务先预占积分，成功结算，失败按原批次释放。支持退款追缴、到期、续订、兑换码和推广提现记录。
- **站点运营**。用户中心、工单收件箱、博客、付费展示审核、用户动态、转化统计和通知队列。提现由管理员在线下打款后确认。
- **机器访问**。在访问令牌页选择操作范围，从 `/api/operations` 读取当前可用操作。REST、OpenAPI、MCP 使用同一操作定义。敏感操作可预览，机器发起的审批请求由人复核，再按当前权限执行。
- **部署**。公共页面由 Start 在服务端渲染。Node 和 Workers 使用相同的页面和业务接口，按各自的部署配置连接数据库。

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

## 运行边界

[验证手册](docs/testing.md)列出本机测试与上线前复核项。

两个部署目标共用关系表和按工作区划分的业务事务。订阅和退款按支付渠道分别支持。上线前需完成商户沙盒、邮件、模型、对象存储和目标运行环境的实际联调。使用不同数据库隔离开发和生产。源代码许可见 [LICENSE](LICENSE)，外部服务依照各自条款计费。
