# 产品配置与业务开发

在仓库根目录安装依赖并运行 `npm run dev`。修改 [src/product.json](../src/product.json) 后重启开发服务，生产环境重新构建。该文件会随前端公开，服务端密钥只放在部署环境或[凭据管理](settings.md)中。

## 创建品牌首页

项目根目录就是应用。修改 [产品配置](../src/product.json) 和 [首页组件](../src/site/Home.tsx)，替换 [标题与摘要](../src/site/content.ts)、[站点图标和分享图](ui.md#品牌素材)。首页直接由 [根路由](../src/routes/{-$locale}.index.tsx) 渲染，中英文共享同一份代码。站点设置中已保存的名称优先于源码默认值。

```json
{
  "brand": "Field Notes",
  "brandZh": "野外手记",
  "showPoweredBy": true,
  "features": ["billing", "support"]
}
```

页脚的 `Powered by TenonBox` 链接随当前语言指向[中文官网](https://tenonbox.cearl.cc/)或[英文官网](https://tenonbox.cearl.cc/en/)。将 `showPoweredBy` 设为 `false` 或删除该字段即可隐藏，站点品牌和其他页脚链接不受影响。

## 示例业务

图片工具覆盖一次从匿名试用到付费保存的完整流程。可从下列位置逐层替换。

| 用户动作 | 代码入口 | 约束 |
| --- | --- | --- |
| 导航和帮助 | [project.ts](../src/ui/project.ts)、[help.ts](../src/site/help.ts) | 导航只登记入口名称和顺序。帮助与首页共用常见问题，实际扣费规则从产品配置读取 |
| 查看首页 | [Home.tsx](../src/site/Home.tsx)、[Comparison.tsx](../src/site/Comparison.tsx) | 两张示例图片在 `public/sample`，大小按实际字节计算，更换时同步 [content.ts](../src/site/content.ts) |
| 处理图片 | [Compressor.tsx](../src/site/Compressor.tsx)、[optimizer.ts](../src/site/optimizer.ts) | 仅在浏览器内解码和导出，原图、处理结果和文件名不提交给业务接口 |
| 保存参数 | [ProfileList.tsx](../src/site/ProfileList.tsx)、[profiles.ts](../src/site/profiles.ts) | 客户端发送格式、画质、最长边、预设名称和预期费用，服务器重新核价 |
| 扣费和入库 | [领域操作](../src/domain/project.ts)、[持久化](../src/platform/project.ts)、[数据表](../src/platform/db/project.sqlite.ts) | 在同一事务校验主体、读取其全部预设、更新积分并写回。重复请求不得重复扣款 |
| 购买和消耗 | [初始套餐](../src/site/catalog.ts)、[定价页](../src/site/Pricing.tsx) | 价格以分计。新站首次开户播种，已有站点通过管理后台修改。关闭计费时保存免费，买断站按会员权益校验 |
| 验收 | [单测](../src/platform/project.test.ts)、[浏览器流程](../tests/launch.spec.ts) | 覆盖访客下载、数据隔离、幂等、并发、恢复和删除 |

### 设置初始商品

[初始目录](../src/site/catalog.ts) 只用于新站，已有站点通过 `/admin/catalog` 调整套餐与注册赠点。商品编号最多 32 个字符，用小写字母开头，可含数字和分隔用的连字符。`submission` 由投稿使用。名称、美元分价格、赠送积分和付费周期必须完整，周期可选 `once`、`month`、`year`。目录允许为空，注册赠点可以设为 0。运行 `npm run doctor` 和 `npm run check:arch` 在建站前检查。

模板的商业回归样例使用 Spark 与 Studio 的固定报价和有效期。改动初始商品或赠点时，同步调整依赖这些数据的断言与合成商户夹具。只改已建站点的价格时，用后台保存，避免改写仍须核对的原订单。公开的支持邮箱可在 `src/product.json` 设置 `supportEmail`，用于站点联系入口和账户邮件的默认回复地址。

### 换掉图片工具

直接在当前仓库改源文件。新站还没有业务数据时，可以一并换掉示例表和操作。已上线的应用先备份，按[版本化迁移](databases.md#版本化迁移)处理存量数据。

| 调整 | 需要改的文件 |
| --- | --- |
| 品牌和主流程 | 修改 `src/product.json`、`src/site/Home.tsx` 与 `src/site/content.ts`。保留首页元数据的 `home.title` 和 `home.description` 两组双语文本 |
| 工具入口 | 替换或删除 `src/routes/{-$locale}.compress.tsx`，调整 `src/ui/project.ts`。只提供公开页面时可省略后台菜单和管理面板 |
| 示例组件 | 替换 `src/site/Compressor.tsx`、`Comparison.tsx`、`ProfileList.tsx`、`optimizer.ts`、`profiles.ts` 和 `public/sample/`。删除前检查还有没有页面引用 |
| 收费和帮助 | 编辑 `src/site/catalog.ts`、`Pricing.tsx`、`help.ts`。保留通用购买功能时，定价页可直接渲染 `PlanOptions`。开通博客时替换 `journal.json` 的文章入口和案例 |
| 站点业务 | 登记自己的 [project.json](../src/contracts/project.json)，同步更新 `src/domain/project.ts`、`src/platform/project.ts` 和 `src/platform/db/project.sqlite.ts`。独立示例参考下方的评价模块 |
| 公开内容 | `src/documents/` 中以 `<!-- module: image-profiles -->` 标记的小节会随业务移除而隐藏。发布前将中英文使用说明、隐私条款、服务约定和更新日志换成真实产品内容 |
| 验收 | 将 `src/site/optimizer.test.ts`、`src/platform/project.test.ts`、`tests/launch.spec.ts` 换成新业务的测试。用访客、普通用户和管理员验证一次主流程，核对手机布局和数据归属 |

以纯前端字数统计工具为例，把输入和计数放在 `Home.tsx`。无需业务表时，`src/contracts/project.json` 填 `{}`，`ProjectState` 改为 `Record<never, never>`。保留 `projectDomain`、`projectStores`、`projectUi` 的类型，值设为空数组，项目表文件保留 `export {}`。在 `help.ts` 提供新主题或让 `productHelp` 返回空数组。免费站点将 `features` 设为 `[]`，账户、权限和管理后台仍然可用。

替换后运行 `npm run db:generate`、`npm run check:arch`、`npm run build`。检查首页、帮助、两种语言的文档、`/sitemap.xml` 和 `/api/openapi.json`，确认不再出现旧入口。原图片工具 URL 应返回 404。更改品牌后还应替换 `public/tenon.svg` 与 `public/social.svg`。

## 功能开关

`features` 控制内置业务的导航、路由、操作和服务接入。`[]` 保留身份、账户、权限、通知与基础页面。`content` 提供文章，`support` 提供工单，`agents` 提供访问令牌和 MCP。`ai` 创作、`showcase` 付费投稿、`affiliate` 推广和 `redeem` 兑换码都依赖 `billing`。移除计费时需一并停用。直接调整同一份配置即可尝试不同产品。

| 场景 | `features` |
| --- | --- |
| 免费工具、登录后同步 | `[]` |
| 一次购买、订阅或按用量收费 | `["billing"]` |
| 内容站和帮助中心 | `["content", "support"]` |
| 会员站和兑换码活动 | `["billing", "redeem"]` |
| AI 创作与对话 | `["billing", "ai"]` |
| 项目目录与推广 | `["billing", "showcase", "affiliate"]` |
| 提供机器访问的工具 | `["billing", "agents"]` |

各场景沿用站点现有首页。买断商品、服务商和法律页面需另行配置。

停用模块后，浏览器会话、工作区查询和服务商清单会省略相应字段。以计费为例，已启用但没有在售商品时返回 `plans: []`，停用后没有 `plans` 和 `balance`。读价格前确认功能已启用且报价可用，缺少报价时禁用购买。源码、依赖、表和历史数据继续保留。已有授权不会自动撤销。生产切换前可先[暂停接收新订单](commerce.md#暂停接收新订单)，核对在途订单、订阅和任务，按需撤销令牌。需要继续接收支付回调时保持 `billing` 和原渠道凭据可用。详见[交易规则](commerce.md)。

启用 `agents` 后默认只有管理员能管理和使用访问令牌。仅当产品对用户提供 API 时，额外设置 `"personalApiKeys": true`。详见[访问规则](platform.md#agent-和开放接口)。买断站不显示积分页面、订阅台账和相应的委派权限。历史订单、退款和已保存的收款配置仍可维护。

## 模块边界

普通组件、帮助函数、单测和文档可以直接增删或改名。为已有模块增加操作、表或受开关控制的路由时，在 [modules.ts](../src/contracts/modules.ts) 中更新对应的 `operations`、`tables` 或 `routes`。`deps` 表示跨模块依赖，`platformActions` 记录由平台处理的动作。业务文件通过普通 import 引用，npm 依赖由根目录的 `package.json` 管理。

| 位置 | 职责 |
| --- | --- |
| `src/modules/<模块名>/` | `domain.ts` 注册操作和履约钩子，`store.ts` 接入读写、HTTP 和平台动作，`search.ts` 定义检索和分页，由同目录的 `store.ts` 引入，`ui.tsx` 注册菜单和页面。按需提供 `config.ts` 和 `providers.ts` |
| 模块内的 `domain/`、`ui/`、`platform/`、`providers/`、`contracts/` | 分别存放业务规则、页面组件、服务端实现、服务商适配和专属契约。单测与对应实现同层，专用报表查询放在 `platform/db/` |
| 模块根目录的 `schema.sqlite.ts`、`schema.pg.ts`、`migrations.ts` | 维护 SQLite 表定义，生成 PostgreSQL 方言，登记结构版本和迁移 |
| `src/routes/`、`cli/`、`tests/` | 保留 Start 文件路由、命令行入口和浏览器验收 |
| `src/domain/`、`src/ui/`、`src/platform/` 等公共目录 | 放置核心能力和多模块共用的实现。各层使用自己的 TypeScript 入口 |

领域与存储入口在 `src/domain/modules.ts` 和 `src/platform/modules.ts`。导航和后台入口在 `src/ui/routes.ts`，查询在 `src/platform/db/search.ts`，外部服务在 `src/providers/index.ts`。浏览器和领域代码不能导入服务端驱动。事务选取的记录仅包含本次操作需要的部分，跨模块履约约定见[支付履约](commerce.md#支付履约)。

### 数据和接口归属

- 在模块的 `domain/model.ts` 定义本业务的记录和初始状态。需要提供首屏摘要时，在模块的 `domain/view.ts` 按可见字段组装，再由 [工作区视图](../src/domain/view.ts) 按开关组合。仅某一页需要的详情优先通过只读操作获取。
- [浏览器投影](../src/platform/browser-view.ts) 供匿名 SSR、已登录首屏和浏览器刷新共用。前端的 `State` 类型由这份输出和会话字段推导。分页详情与摘要分开处理。展示类型就近引用模块的公开投影。例如[订单类型](../src/modules/billing/ui/orders.ts)分别描述个人明细和后台摘要。订单、通知等敏感记录要验证拒绝访问和字段白名单。
- `store.ts` 的 `search` 与操作名一同确定列表归属。自定义 JSON 或二进制入口分别使用 `post`、`route`。上传端点在 `mediaPaths` 声明前缀，由公共层先检查同源与频率，模块负责身份、归属、大小、格式和可见性。不得把文件交给常规 JSON 解析器。
- 对外结果在操作的 `outputSchema` 中声明，标准分页使用 `readPage`。用实际响应核对字段，详见[客户端契约](contract.md#用接口描述生成客户端)。
- 管理员或用户需要审批报价时，模块在 `TenonModule.approvalQuote` 只返回核价所需的非敏感字段。预演、申请和审批通过时都重新计算。需要额外校验的操作用 `checkApproval` 复核旧报价的适用条件。用 `hidePreviewResult` 隐藏预演中的一次性秘密，`auditSuffix` 只允许追加服务端生成的标识符和固定状态。
- 收款、模型服务等外部请求在模块 `config.ts` 声明路径、认证和沙盒限制，在 `providers.ts` 选择事务记录。只有显式登记的签名回调可免浏览器同源验证。回调须使用原始正文验签。
- 公开页面和索引共用路由开关与可见性。项目页面在 `publicPages` 登记。已发布文章等动态路径由模块 `store.ts` 的 `publicPaths` 提供。
- 注册时只对已启用模块调用 `prepareSignup`。首个账户、注销、换主和显式回填是不同的生命周期。停用模块仍可能持有未结款项或个人信息，注销前也要检查这些记录。

## 自有业务模块

单独增加页面可以直接在 `src/routes/` 创建[文件路由](start.md#页面与会话)。需要接入统一操作、权限、检索或备份时，可参照 [tests/project-module.mjs](../tests/project-module.mjs) 的评价业务。在 `src/contracts/project.json` 登记全局唯一的表名和操作名。`npm run check:arch` 会检查依赖、重复名称和实际实现。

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
| `src/domain/project.ts` | 在 `ProjectState` 声明本业务需要的记录，在 `projectDomain` 加入 `TenonModule`，用 `operation` 明确角色、输入、可否授权给令牌及是否须审批 |
| `src/platform/project.ts` | 在 `projectStores` 注册同名 `ModuleStore`。`prepare` 按授权主体选取所需记录，`bind` 声明保存规则，`persist` 可提交显式 SQL |
| `src/ui/project.ts` | 需要在界面中提供导航时加入 `projectUi`。路径归属来自项目声明，双语文件路由放在 `src/routes` |
| `src/platform/db/project.sqlite.ts` | 使用 `columns.sqlite.ts` 定义 Drizzle 表和约束 |
| `src/platform/db/project.pg.ts` | 由 `npm run db:generate` 递归生成并随项目提交 |
| `src/platform/db/project.migrations.ts` | 按版本保存自有表变更前的列名和增量 SQL，详见[版本化迁移](databases.md#版本化迁移) |

`ModuleStore.page` 按页面读取公开配置，`workspace` 只在已确认账户及工作区归属后运行。两者只对启用的模块生效。`creditHolds` 的超时和退款处理覆盖已停用的模块，以便结清历史预占。模块可用 `unit.registerWrites` 为自己的表登记写入顺序、插入条件或并发更新保护。每张表只接受一份策略。

`ModuleStore.queries` 按名称登记已声明的只读操作，接收授权后的用户、查询窗口和领域计算结果。`search.accountFields` 可在管理员浏览器会话的 `admin.accounts` 查询中追加列。普通用户、受委派人员和机器令牌均无法读取这些附加列。

公开路由须有对应的 `src/routes/{-$locale}.reviews.tsx` 文件，使用 `pageLoader` 和 `routeHead`。只有在 `publicPages` 明确配置的项目页面会进入双语 SEO、站点地图和 `llms.txt`。私有页用 `requireAccount` 进行会话鉴权。

列表操作同时登记在领域的 `queries` 和仓储的 `search.lists` 或 `search.reports` 中。用 `list` 指定可投影字段、允许检索的列、排序和条件，调用者身份与数据范围由服务端约束。后台可用 `<AdminList operation={projectList('review.list')} filters={{pinned:true}} ... />`，额外筛选键要在操作输入契约中声明。`delegations` 将管理操作绑定到后台分区和双语权限名称。权限组成员只得到被授予的操作，撤回授权会收窄既有令牌的可用范围。

独立实现可以放在 `src/modules/reviews/`，从各层的项目入口引入。模块之间的静态导入、类型导入及动态导入均须与 `deps` 一致。页面、领域规则不能直接调用服务端存储或服务商。

项目模块常驻，依赖的内置模块需要启用。操作通过统一授权、审批、审计、OpenAPI 和启用的 MCP 服务暴露。表纳入结构检查和加密备份。`unit.append` 只写新增记录，`unit.save` 默认保留未出现的行。只有明确拥有完整集合并需要同步删除时才能使用 `replace`。事务回调可能重试，外部副作用应在提交后执行。

运行 `npm run check:arch`、`npm run typecheck` 和 `npm test`。运行 `node tests/project-module.mjs`，用合成评价验证授权、撤回、筛选、公开发现、幂等、审计、MCP、加密恢复、嵌套表及增量迁移。

## 已有工具前台接入

在 `src/product.json` 中按需加入以下公开字段。既有编辑器可作为同一 Worker 的静态资源交付，账户页和管理后台继续使用 Start 路由。外层站点要为其静态页面保留原路径和独立构建资源，避免覆盖平台文件。

```json
{
  "lifetime": { "id": "pro-lifetime", "name": "PRO", "price": 1500, "cnyPrice": 6900 },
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

- `lifetime` 适用于全新单商品站。商品编号是长期权益标识，上线后不改。首次初始化按美元分写入，后续在后台改名、调价或下架。只对在售新订单生效。人民币价格可在 `lifetime.cnyPrice` 设置，单位为分。部署环境提供 `CNY_PRICES` 时以该映射为准，空对象关闭人民币报价。`regular`、`cnyRegular` 分别表示美元和人民币原价，供页面划线展示。已付订单和[永久赠送](commerce.md#兑换和赠送)均可开通永久权益。限时赠送、会员码和试用各有到期日。买断站不生成积分，不要启用依赖积分消费的 AI 功能。
- `paymentChannels` 限制新订单的收款渠道。保留旧渠道凭据以核验迟到的回调、查询与退款。独立前台用 `GET /api/access` 获取本人权益、订单、公开报价、公告和登录能力。可通过 `import type` 引用 [AccessSnapshot](../src/modules/billing/contracts/access.ts)。`entitlement` 分为 `free`、`trial`、`member` 和 `lifetime`。临时权益到期时重新获取快照。停卖时 `salesPaused` 为真，新单渠道 `checkouts` 为空，已有订单和会员记录仍可查询。
- 新购用服务端展示的 `plan` 向 `POST /api/actions/billing.checkout` 提交 `planId`、`expectedPrice`、`expectedCredits` 和 `expectedCnyPrice`（无报价时传 0）。携带 `Idempotency-Key`，同一次重试沿用原键。价格冲突时刷新报价并重新确认。已绑定的待付单沿用原单号、金额、渠道和模式。`paymentExpiresAt` 只表示当前渠道链接的有效期，不能据此判定付款结果。
- 取得订单号后按[渠道说明](providers.md)发起支付。回跳时先核对本人订单号，再用 `POST /api/payments/status` 查单并刷新快照。沙盒只调用 `billing.pay`。付费权限必须依据服务端权益，不能从回跳 URL 或本地存储取得。
- `POST /api/payments/cancel` 接收 `{orderId}`。仅本人可取消买断订单。未创建收银台时可本地取消。已绑定的 Stripe 会话先申请关单，其他渠道以查单结果为准。无法确认失效时继续保留绑定。
- `externalApp` 路径按中文、英文和可选的日文排列。站点外层负责提供同源页面。第三方登录使用 `/api/auth/oauth/google` 或 `/api/auth/oauth/github`，传入 `lang=zh|en|ja` 以及 `callbackUrl=/` 或 `callbackUrl=/pricing`，分别回到对应语言的首页或定价页。登录未完成时返回 `authError=1`。平台后台仍使用 `/zh/admin` 和 `/admin`。
- `npm test` 使用项目配置。买断站验收在独立产品目录加载合成商品与渠道，覆盖登录、购买、送会员、退款及权益回退。改动默认套餐或渠道时，同步调整依赖这些报价的样本。
