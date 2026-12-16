# 产品预设

编辑 `src/product.json` 更换公开品牌和首页，重启开发服务或重新构建后生效。该文件随前端资源发布，不得放置凭据。图标见 `public/tenon.svg`。可用 `src/product.ts` 导出的 `product` 和 `enabled(feature)` 判断模块。服务端同时约束业务操作、令牌、MCP、回调入口和 OpenAPI。

| 预设 | 首页 | 功能 |
| --- | --- | --- |
| minimal | /docs | 账户与基础页面 |
| saas | /pricing | billing、affiliate、support、agents |
| studio | / | 全部模块 |
| content | /blog | content、showcase、billing、support |
| api | /docs | billing、agents、support |

`ai`、`showcase`、`affiliate` 依赖 `billing`。关闭模块不会删除已有数据或清理已签发的授权。生产切换前应先结清订单和待处理事项，并按需撤销令牌。升级时保留本地的 `src/product.json`，不会重置品牌或功能。
