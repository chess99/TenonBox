# 产品预设

编辑 `src/product.json` 更换公开品牌和首页，重启开发服务或重新构建后生效。该文件随前端资源发布，不得放置凭据。图标见 `public/tenon.svg`。可用 `src/product.ts` 导出的 `product` 和 `enabled(feature)` 判断模块。服务端同时约束业务操作、令牌、MCP、回调入口和 OpenAPI。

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

创建时指定品牌还会生成首字图标、带品牌名的分享图和静态 HTML 标题；这些素材归项目所有，升级时保留。新版预设首页均保留主标题与注册按钮，`blocks` 控制其下方区块的顺序及取舍：story（说明）、workflow（使用流程）、faq（常见问题）。生成后可在 `src/product.json` 改顺序或置空；旧配置没有该字段时采用默认排列。关闭展示模块后不再显示投稿和目录的承诺；关闭支付后不再链接定价。要自定义首页主文案，在同一文件添加 `"launchCopy":{"title":["中文标题","English title"],"summary":["中文简介","English description"]}`；此配置也用于分享摘要。自主编辑的介绍需与实际启用的模块一致。切换中英文及明暗主题可预览两套布局。已有预设的默认首页不变。

## 模块边界

`src/contracts/modules.ts` 中的 `core` 记录公共表和操作，`modules` 逐项列出模块依赖、SQL 表名、领域操作、前端入口、专属源码与 npm 包。CLI 添加和移除功能时读取 `deps`。令牌签发、撤销及审批决定由平台单独处理，列在 `platformActions`。文章详情沿用 `/blog` 的开关。

## 物理分发范围

根仓库始终保留 7 个模块、43 张表和全套测试。生成目录的 `.tenonbox.json` 用 `modules` 记录已安装的模块，`src/product.json` 的 `features` 只允许启用其中的模块。使用 [CLI](cli.md) 添加或移除模块，避免手工改动安装清单。

| 创建选项 | 新库表数 | 领域操作数 | 模块路由入口数 | 直接运行依赖数 |
| --- | ---: | ---: | ---: | ---: |
| `--preset studio` | 42 | 79 | 12 | 7 |
| `--preset saas` | 38 | 62 | 6 | 6 |
| `--preset api` | 31 | 48 | 5 | 6 |
| `--preset content` | 29 | 46 | 5 | 7 |
| `--preset content --without billing,showcase` | 18 | 17 | 2 | 7 |
| `--preset minimal` | 17 | 13 | 0 | 6 |
| `--preset minimal --with ai` | 29 | 47 | 5 | 6 |

17 张核心表覆盖账户、工作区、角色、会话、凭据、审计、幂等、通知、系统状态和迁移记录。纯内容站只增加 `posts`，需要工单可再加 `--with support`。只有包含内容模块的项目需要 `react-markdown`。表数按新建空库统计，路由数不含公共页面，依赖数按根包的 `dependencies` 统计。

`schema_migrations` 随核心分发。工作区版本和角色更新时间适用于所有预设，审批归属迁移只随 `agents` 安装。移除模块后旧库保留历史记录，使用 `npm run db -- status` 只读核对。品牌、站点文案和图标属于 `starter`，切换模块不会用发行版覆盖定制内容。详见[文件归属与升级](cli.md#升级)。

独占文件及各模块的单测和浏览器用例由 `src/contracts/modules.ts` 声明。`cli/files.mjs` 登记全部分发文件，保留核心测试，排除发行专用的验收脚本。共享 TypeScript 入口中的单行使用行尾 `// @only 模块名`，连续区段用独立的 `// @module 模块名` 和 `// @end`，JSX 子节点用同义的 JSX 注释。标记直接围住完整导入、注册项、语句或组件。保留的代码仍是普通 TypeScript，可在没有发行源时继续移除模块。两种数据库方言都要同步标记，并通过架构检查验证。
