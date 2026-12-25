# 产品预设

编辑 `src/product.json` 更换公开品牌和首页，重启开发服务或重新构建后生效。该文件随前端资源发布，不得放置凭据。图标和分享图的替换方式见[品牌素材](ui.md#品牌素材)。可用 `src/product.ts` 导出的 `product` 和 `enabled(feature)` 判断模块。服务端同时约束业务操作、令牌、MCP、回调入口和 OpenAPI。

| 预设 | 首页 | 功能 |
| --- | --- | --- |
| launch | /welcome | 会员服务首页，billing、support |
| directory | /welcome | 项目目录首页，showcase、billing、content |
| minimal | /docs | 账户与基础页面 |
| saas | /pricing | billing、affiliate、support、agents |
| studio | / | 全部模块 |
| content | /blog | content、showcase、billing |
| api | /docs | billing、agents、support |

`ai`、`showcase`、`affiliate` 依赖 `billing`。关闭模块不会删除已有数据或清理已签发的授权。生产切换前应先结清订单和待处理事项，并按需撤销令牌。升级时保留本地的 `src/product.json`，不会重置品牌或功能。

## 创建品牌首页

```sh
node cli/tenonbox.mjs create ./my-site --preset launch --brand "Field Notes" --brand-zh "野外手记" --blocks story,workflow,faq
node cli/tenonbox.mjs create ./my-directory --preset directory --brand "Atelier" --blocks workflow,faq
```

创建时指定品牌还会生成首字图标和带品牌名的分享图；这些素材归项目所有，升级时保留。新版预设首页均保留主标题与注册按钮，`blocks` 控制可选说明区块的顺序及取舍：story（说明）、workflow（使用流程）、faq（常见问题）。生成后可在 `src/product.json` 改顺序或置空；旧配置没有该字段时采用默认排列。关闭展示模块后不再显示投稿和目录的承诺；关闭支付后不再链接定价。要自定义首页主文案，在同一文件添加 `"launchCopy":{"title":["中文标题","English title"],"summary":["中文简介","English description"]}`；此配置也用于分享摘要。自主编辑的介绍需与实际启用的模块一致。切换中英文及明暗主题可预览两套布局。已有预设的默认首页不变。

## 模块边界

`src/contracts/modules.ts` 中的 `core` 记录公共表和操作，`modules` 逐项列出模块依赖、SQL 表名、领域操作、前端入口、专属源码与 npm 包。CLI 添加和移除功能时读取 `deps`。令牌签发、撤销及审批决定由平台单独处理，列在 `platformActions`。文章详情沿用 `/blog` 的开关。

| 位置 | 职责 |
| --- | --- |
| `src/modules/<模块名>/` | `domain.ts` 注册操作和履约钩子，`store.ts` 接入读写、HTTP 和平台动作，`search.ts` 注册检索和分页，`ui.tsx` 注册菜单和页面。按需提供 `config.ts` 和 `providers.ts` |
| 模块内的 `domain/`、`ui/`、`platform/`、`providers/`、`contracts/` | 分别存放业务规则、页面组件、服务端实现、服务商适配和专属契约。单测与对应实现同层，专用报表查询放在 `platform/db/` |
| 模块根目录的 `schema.sqlite.ts`、`schema.pg.ts`、`migrations.ts` | 维护 SQLite 表定义，生成 PostgreSQL 方言，登记结构版本和迁移 |
| `src/routes/`、`cli/`、`tests/` | 保留 Start 文件路由、命令行入口和浏览器验收。模块独占的入口随模块一起增删 |
| `src/domain/`、`src/ui/`、`src/platform/` 等公共目录 | 放置核心能力和多模块共用的实现。各层通过静态注册表接入已安装模块 |

发行源在 `src/contracts/modules.ts` 的 `definitions` 中声明文件归属。以工单为例，`files` 使用模块内相对路径，如 `ui/Support.tsx` 和 `platform/support.test.ts`。`entries` 使用项目相对路径，如 `src/routes/{-$locale}.support.tsx` 和 `tests/support.spec.ts`。七个固定入口由 `entryFiles` 统一添加。清单导出的 `modules.support.files` 已合并上述路径。

多模块共用文件留在公共目录，各使用方把项目相对路径列入 `shared`。`cli/files.mjs` 维护核心和发行验收文件，不重复列出模块文件。

共享的事务状态 `DomainState` 和服务接口 `Services` 分别定义在 `src/domain/model.ts` 和 `src/domain/module.ts`。状态里有某个字段不代表相应模块已安装，也不代表当前事务已读取这些记录。业务规则由所属模块提供，跨模块调用须声明直接依赖。可选的订单履约与积分预占分别通过 `fulfillment` 和 `creditHolds` 钩子接入，详见[支付履约](commerce.md#支付履约)。

## 物理分发范围

根仓库始终保留 7 个模块和全套测试。生成目录的 `.tenonbox.json` 用 `modules` 记录已安装的模块，`src/product.json` 的 `features` 只允许启用其中的模块。使用 [CLI](cli.md) 添加或移除模块，避免手工改动安装清单。

每个生成项目可执行 `npm run check:arch` 查看实际表数、操作和模块路由数。`npm ci` 按该项目裁剪后的根锁文件安装。

公共文档使用 `react-markdown`，最小项目也安装它。`ai` 和 `content` 共用 `src/domain/art.ts`，移除最后一个使用方时才删除。创作台的海报样例在 `src/modules/ai/domain/samples.ts`，仅随 `ai` 分发。`ai` 和 `billing` 共用 `src/providers/http.ts`，支付专用请求逻辑在 `src/modules/billing/providers/gateway.ts`。

`--database` 选择持续集成目标。驱动按连接加载，发行项目保留跨库备份恢复和 Hyperdrive 所需的驱动。

`schema_migrations` 分别登记核心和各模块的结构版本。移除代码后原库中的表会保留，使用 `npm run db -- status` 只读核对。品牌、项目扩展、工作流与部署绑定归项目所有，详见[文件归属与升级](cli.md#升级)。

脚手架按依赖顺序生成分层注册表。浏览器、纯领域、服务端和数据库分别使用自己的入口，避免把服务端驱动引入浏览器。`node scripts/generate-modules.mjs --check` 核对注册表，`node scripts/generate-schema.mjs --check` 核对方言定义。模块增删只改选中的文件、注册表、产品开关和依赖清单。

## 自有业务模块

项目的七个扩展文件归项目维护者所有，升级时保留。操作和表名须全局唯一。以评价模块 `reviews` 为例，在 `src/contracts/project.json` 登记公开元数据。CLI 在修改功能开关或文件前检查该清单，依赖项缺失、重复或成环都会中止操作。`src/contracts/project.ts` 负责校验清单，随框架升级。

```json
{
  "reviews": {
    "version": 1,
    "deps": [],
    "routes": ["/reviews"],
    "tables": ["reviews"],
    "publicPages": [{"path":"/reviews", "title":["评价","Reviews"], "description":["公开评价","Published reviews"]}],
    "delegations": [{"operation":"review.list", "section":"reviews", "label":["查看全部评价","Read all reviews"]}],
    "lists": ["review.list"],
    "operations": ["review.submit", "review.mine", "review.list"]
  }
}
```

| 文件 | 职责 |
| --- | --- |
| `src/domain/project.ts` | 在 `projectDomain` 加入 `TenonModule`，用 `operation` 明确角色、输入、可否授权给令牌及是否须审批 |
| `src/platform/project.ts` | 在 `projectStores` 注册同名 `ModuleStore`。`prepare` 按授权主体选取所需记录，`bind` 声明保存规则，`persist` 可提交显式 SQL |
| `src/ui/project.ts` | 有页面时加入 `projectUi`，在 `src/routes` 增加对应的双语文件路由 |
| `src/platform/db/project.sqlite.ts` | 使用 `columns.sqlite.ts` 定义 Drizzle 表和约束 |
| `src/platform/db/project.pg.ts` | 由 `node scripts/generate-schema.mjs` 递归生成并随项目提交 |
| `src/platform/db/project.migrations.ts` | 按版本逐步登记自有表的新增列，详见[版本化迁移](databases.md#版本化迁移) |

`ModuleStore.page` 按页面读取公开配置，`workspace` 只在已确认账户及工作区归属后运行。两者只对启用的模块生效。`creditHolds` 的超时和退款处理覆盖已安装但停用的模块，以便结清历史预占。模块可用 `unit.registerWrites` 为自己的表登记写入顺序、插入条件或并发更新保护。每张表只接受一份策略。

`ModuleStore.queries` 按名称登记已声明的只读操作，接收授权后的用户、查询窗口和领域计算结果。`search.accountFields` 可在管理员浏览器会话的 `admin.accounts` 查询中追加列。普通用户、受委派人员和机器令牌均无法读取这些附加列。

公开路由须有对应的 `src/routes/{-$locale}.reviews.tsx` 文件，使用 `pageLoader` 和 `routeHead`。只有在 `publicPages` 明确配置的项目页面会进入双语 SEO、站点地图和 `llms.txt`。私有页用 `requireAccount` 进行会话鉴权。

列表操作同时登记在领域的 `queries` 和仓储的 `search.lists` 或 `search.reports` 中。用 `list` 指定可投影字段、允许检索的列、排序和条件，调用者身份与数据范围由服务端约束。后台可用 `<AdminList operation={projectList('review.list')} filters={{pinned:true}} ... />`，额外筛选键要在操作输入契约中声明。`delegations` 将管理操作绑定到后台分区和双语权限名称。权限组成员只得到被授予的操作，撤回授权会收窄既有令牌的可用范围。

独立实现可以放在 `src/modules/reviews/`，从各层的项目入口引入。模块之间的静态导入、类型导入及动态导入均须与 `deps` 一致。页面、领域规则不能直接调用服务端存储或服务商。

项目模块常驻，依赖的内置模块需要安装并启用。操作通过统一授权、审批、审计、OpenAPI 和已安装的 MCP 服务暴露。表纳入结构检查和加密备份。`unit.append` 只写新增记录，`unit.save` 默认保留未出现的行。只有明确拥有完整集合并需要同步删除时才能使用 `replace`。事务回调可能重试，外部副作用应在提交后执行。

运行 `npm run check:arch`、`npm run typecheck` 和 `npm test`。发行仓库另有 `node tests/project-module.mjs`，用合成评价验证授权、撤回、筛选、公开发现、幂等、审计、MCP、加密恢复、嵌套表及增量升级。


品牌首页的功能入口、可信信息、可购套餐和底部行动区随当前模块/渠道显示；停卖商品不出现在首页。默认可信信息指向站点自身的更新和隐私记录，不会生成虚构评价。仅在取得公开引用授权时，才在 `src/product.json` 设置 `launchTestimonial`（`author` 为真实署名，`quote` 为中文及英文两段原话或经同意的译文）；移除此配置即可撤下引用。

## 已有工具前台接入

使用 CLI 生成独立的 D1 项目，将生成目录、锁文件、`.tenonbox.json` 和 `.tenonbox-base/` 一起提交。在 `src/product.json` 中按需加入以下公开字段。既有编辑器可作为同一 Worker 的静态资源交付，账户页和管理后台继续使用 Start 路由。外层站点要为其静态页面保留原路径和独立构建资源，避免覆盖平台文件。

```json
{
  "lifetime": { "id": "pro-lifetime", "name": "PRO", "price": 1500 },
  "paymentChannels": ["creem"],
  "emailOtp": true,
  "selfServiceDeletion": true,
  "externalApp": {
    "home": ["/", "/en/", "/ja/"],
    "pricing": ["/pricing/", "/en/pricing/", "/ja/pricing/"],
    "privacy": ["/privacy/", "/en/privacy/"],
    "terms": ["/terms/", "/en/terms/"]
  }
}
```

- `lifetime` 适用于全新单商品站。商品编号是长期权益标识，上线后不改。首次初始化按美元分写入，后续在后台改名、调价或下架。只对在售新订单生效。人民币价格取自 `CNY_PRICES`，修改商品名或美元价格会保留该报价来源。永久权益以此商品的已付订单为准。赠送、会员码和试用使用独立的到期日，不生成积分。买断站不要启用依赖积分消费的 AI 功能。
- `paymentChannels` 限制新订单的收款渠道。保留旧渠道凭据以核验迟到的回调、查询与退款。独立前台用 `GET /api/access` 获取本人订单、限时会员、在售商品、公告和登录能力。`checkouts` 列出商品可用的渠道，`checkout` 为首选入口。先调用 `billing.checkout` 提交报价，再用订单号请求渠道会话。权益仅按服务端验签回执发放。
- `POST /api/payments/cancel` 接收 `{orderId}`。只允许本人取消未绑定的待付款订单或经查证仍待付的 Creem 买断订单。已发出的收银台无法远程作废，购买者应丢弃旧链接。签名验证通过的迟到付款仍入账。
- `externalApp` 路径按中文、英文排列，定价可额外指定日文。站点外层负责提供这些同源路径。平台后台仍使用 `/zh/admin` 和 `/admin`。
- `npm test` 使用项目配置。买断站验收在独立产品目录加载合成商品与渠道，覆盖登录、购买、送会员、退款及权益回退。改动默认套餐或渠道时，同步调整依赖这些报价的样本。
