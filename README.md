# TenonBox 榫盒

用一套 TypeScript 工程创建可收费的 Web 产品。先在本机试用完整流程，再接入自己的身份、收款、模型和存储服务。采用 Apache-2.0 许可。

## 五分钟体验

使用 Node.js 24.12+ 和 npm，打开仓库根目录。

```sh
npm ci
npm run dev
```

访问 [本机工作台](http://127.0.0.1:5173)。在默认的 Studio 预设里输入海报标题，选择风格和比例，注册后生成、下载 SVG。沙盒第一位注册用户同时拥有管理员权限。新账号获得 30 点，生成一张海报需要 4 点。购买一次 Spark 后可用积分应为 126 点，管理员全额退回这笔订单后剩余 26 点。

沙盒不需要外部账号。它以本地程序绘制海报、生成示例文案、WAV 乐句和 SVG 动画。登录验证、支付和模型服务在本机模拟。开发服务器和重置邮件预览仅供本机使用。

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
| studio | 创作台 | 图片、对话、音视频和创作记录 |
| saas | 定价页 | 收费应用、订阅、邀请返佣 |
| content | 博客 | 文章发布、付费收录、展示审核 |
| api | API 控制台 | 访问令牌、接口与计费 |
| minimal | 账户中心 | 以身份与管理能力为起点自建应用 |

只发布文章时，使用 `node cli/tenonbox.mjs create ../journal --preset content --without billing,showcase`，新库建立 17 张核心表和文章表。完整项目共 37 张表。需要创作功能时，`--with ai` 会一并安装计费模块。

在 [产品配置](src/product.json) 修改公开品牌。生成项目只分发所选模块的业务代码、表定义、路由和依赖。`disable` 和 `enable` 切换已安装功能，`remove` 移除代码并保留旧库数据，`add --source` 从发行目录恢复。CLI 升级会比较生成时、本地和新版本的文件指纹，有冲突时停在写入之前。详见 [脚手架](docs/cli.md) 和 [模块依赖](docs/presets.md)。

## 升级已有项目

从新发行目录运行 `node cli/tenonbox.mjs inspect --dir ../my-studio` 查看文件归属。升级会比较受管源码（`managed`）和生成配置（`generated`）的指纹。初始文件（`starter`）交给项目维护者定制，已有的品牌、首页和说明会保留。自建文件（`user`）不参与更新。

```sh
node cli/tenonbox.mjs upgrade check --dir ../my-studio
node cli/tenonbox.mjs upgrade plan --dir ../my-studio
node cli/tenonbox.mjs upgrade apply --dir ../my-studio
node cli/tenonbox.mjs upgrade verify --dir ../my-studio
```

先备份数据库。在生成项目中执行 `npm ci`，确认目标库和环境后用 `npm run db -- status` 和 `npm run db -- migrate --dry-run` 查看迁移计划。执行 `npm run db -- migrate` 后核对 `schema_migrations` 记录。D1 在 Workers 连接时自动迁移。详见[数据库维护](docs/databases.md#版本化迁移)。

## 框架与运行环境

项目预设与框架可以分别选择。默认使用 Vite，Node 与 Workers 共用同一个请求处理器。可选入口使用独立锁文件，生成时仅包含选定的适配器。以下示例选择 TanStack Start，将 start 换成 next 即可选择 Next.js。

```sh
node cli/tenonbox.mjs create ../my-app --framework start --preset studio
cd ../my-app
npm ci
npm ci --prefix adapters/start
npm run dev --prefix adapters/start
```

| 入口 | 服务端 | 接入说明 |
| --- | --- | --- |
| Vite + TanStack Router | Node.js、Docker、Cloudflare Workers | [部署指南](docs/deployment.md) |
| Next.js App Router | 常驻 Node.js | [Next.js 指南](docs/next.md) |
| TanStack Start | 常驻 Node.js | [Start 指南](docs/start.md) |

## 从创作到运营

- **交易与使用量**。商品价格由服务端确定，任务先预占积分，成功结算，失败按原批次释放。支持退款追缴、到期、续订、兑换码和推广提现记录。
- **站点运营**。用户中心、工单收件箱、博客、付费展示审核、用户动态、转化统计和通知队列。提现由管理员在线下打款后确认。
- **机器访问**。在访问令牌页选择操作范围，从 `/api/operations` 读取当前可用操作。REST、OpenAPI、MCP 使用同一操作定义。敏感操作可预览，机器发起的审批请求由人复核，再按当前权限执行。
- **部署**。React、TanStack Router 和 Vite 组成 Web 客户端。服务端通过 Web Request / Response 接入 Node 和 Cloudflare Workers，可选 SQLite、PostgreSQL 或 D1。

## 工程指南

| 任务 | 入口 |
| --- | --- |
| 编辑内容、案例、统计与客服 | [站点配置](docs/content.md) |
| 为产品增加一种业务操作 | [接口约定](docs/contract.md)、[业务模型](docs/domain.md) |
| 配置身份、令牌、审计与通知 | [平台手册](docs/platform.md)、[权限组](docs/roles.md)、[凭据管理](docs/settings.md) |
| 维护套餐、赠送会员和设定佣金 | [交易规则](docs/commerce.md) |
| 接入支付、模型和对象存储 | [服务商说明](docs/providers.md)、[支付宝与微信支付](docs/domestic.md) |
| 构建、备份及部署 | [部署指南](docs/deployment.md)、[数据库与加密快照](docs/databases.md) |
| 本地自动验收与 CI | [验证手册](docs/testing.md) |
| 使用编程助手扩展项目 | [开发约定](AGENTS.md) |

## 运行边界

[M4-C 验收记录](docs/testing.md#m4-c-验收记录)列出三个入口的本机实测结果、模块裁剪范围与上线前复核项。

三种运行环境共用关系表和按工作区划分的业务事务。订阅和退款按支付渠道分别支持。上线前需完成商户沙盒、邮件、模型、对象存储和目标运行环境的实际联调。使用不同数据库隔离开发和生产。源代码许可见 [LICENSE](LICENSE)，外部服务依照各自条款计费。
