# TanStack Start 应用

根目录包含文件路由 `src/routes/` 和依赖锁文件 `package-lock.json`。在此安装并启动应用。

```sh
npm ci
npm run dev
```

本机英文首页为 http://127.0.0.1:5173/ ，中文首页为 http://127.0.0.1:5173/zh/ 。公共页面服务端渲染，登录后的操作仍由服务端检查会话和权限。对外部署前关闭沙盒，勿将开发服务公开。

## 构建

- **Node/Docker**：`npm run build` 生成 `.output/`，包含服务端入口、运行依赖和公开资源。运行 `npm start`。SQLite 使用持久目录；多实例部署请配置 PostgreSQL。
- **Cloudflare Workers**：`npm run build:worker` 生成独立的 `.output-worker/`。本机可运行 `npm run worker:dev`。在根目录的 `wrangler.jsonc` 管理 D1 和 Cron 配置；运行和预演指向构建生成的 `.output-worker/server/wrangler.json`，勿直接修改产物。
- 两个目标均先生成路由树，再进行类型检查和首屏脚本预算检查。Node 使用 `tsconfig.json`，Workers 使用 `tsconfig.worker.json`。两者的 `#tenon/runtime` 分别指向对应的运行时入口，与 Vite 的构建模式一致。修改功能配置后重新构建。构建产物、缓存和路由树不提交到仓库。

## 页面分区

| 分区 | 主要地址 | 开发入口 |
| --- | --- | --- |
| 公开页面 | `/`、`/compress`、`/pricing`、`/blog`、`/docs`、`/help` | 站点导航和对应的文件路由 |
| 认证 | `/sign-in`、`/sign-up`、`/forgot-password`、`/reset-password`、`/verify-email` | [认证页面](../src/ui/Auth.tsx) |
| 用户中心 | `/settings` 下有 `profile`、`security`、`inbox`、`billing`、`payments`、`credits`、`redeem`、`tickets`、`affiliates`、`api-keys`，部分入口受功能开关控制 | [账户布局](../src/ui/SettingsLayout.tsx) 和各模块的 `ui.tsx` |
| 管理后台 | `/admin` 显示概览，`/admin/users`、`/admin/orders`、`/admin/roles` 等分区可独立访问 | [后台导航和权限](../src/ui/admin-navigation.ts) |

订单回跳使用 `/settings/payments?checkout=<订单号>`。管理后台的路径决定当前分区，查询参数只保存列表筛选和页码。切换语言不丢失定位。更改页面地址后同步检查认证回跳、商户返回地址、邮件和通知链接。

## 页面与会话

路由在 `src/routes/` 下逐页声明。文件名里的 `{-$locale}` 对应可选语言段。英文使用无前缀地址，简体中文使用 `/zh`。未知语言、停用模块、隐藏页面和无权限的后台入口都返回 404。兜底路由只处理未匹配地址。

- 公开页面使用 `pageLoader` 和 `routeHead`。[项目自有页面](product.md#自有业务模块)在 `src/contracts/project.json` 中登记 `routes`，通过 `publicPages` 声明可索引页面的双语标题与摘要。站内链接使用 `src/ui/navigation.tsx` 导出的 `Link`，传递无前缀路径。切换语言时保留查询参数和锚点。
- 私有页在 `beforeLoad` 调用 `requireAccount`，读取请求中的会话。未登录访客跳转登录页，回跳路径只保留允许的定位参数。各业务接口独立检查权限与资源归属。
- 服务端从当前请求直接加载数据，浏览器水合时复用同一份快照。站内导航和刷新通过 `GET /api/session?page=/zh/settings` 获取目标视图，后台使用独立路径和浏览器时区偏移，搜索与翻页只改变当前分区的查询参数。页面标题和正文共用一次站点外观读取。常规站点只在账户概览和账单页读取会员、试用与订阅，买断站额外为导航校验权益。仅后台概览和完整状态查询读取转化与趋势统计。权限组按页查询。操作成功后只刷新当前视图，表单使用 `<Send operation="account.update">` 或 `useUi('account.update')` 读取对应的提交状态。
- 公开页面预载匹配的路由代码并流式发送正文。Node 默认允许不带身份、查询串、来源信息及个性偏好的公开 GET 响应共享缓存 60 秒。Workers 默认返回 `private, no-store`。只有按[部署指南](deployment.md)配置旁路规则后才可启用 `TENON_SHARED_HTML=true`。会话、隐私选项和设置 Cookie 的响应都禁止共享缓存。配置反向代理时应保留 `Vary`，对带 Cookie、Authorization 或来源头的请求绕过页面缓存。

## 模块入口

可选模块在各自的 `src/modules/<模块名>/ui.tsx` 按 `ModuleUi` 契约提供导航、账户入口和后台菜单。组件实现在同模块的 `ui/` 目录。`src/ui/routes.ts` 直接导入这些入口，管理面板与用户工具按需加载。受开关控制的页面在 `src/contracts/modules.ts` 声明对应的路由路径。新增路由或调整模块后执行 `npm run typecheck`。

界面主题、组件分层与控件约定见[界面开发](ui.md)。验证范围见[验证手册](testing.md)。
