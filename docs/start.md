# TanStack Start 应用

所有预设共用根目录的 `src/routes/` 和一份 `package-lock.json`。从项目根目录执行：

```sh
npm ci
npm run dev
```

本机英文首页为 http://127.0.0.1:5173/ ，中文首页为 http://127.0.0.1:5173/zh/ 。公共页面服务端渲染，登录后的操作仍由服务端检查会话和权限。对外部署前关闭沙盒，勿将开发服务公开。

## 构建

- **Node/Docker**：`npm run build` 生成 `.output/`，包含服务端入口、运行依赖和公开资源。运行 `npm start`。SQLite 使用持久目录；多实例部署请配置 PostgreSQL。
- **Cloudflare Workers**：`npm run build:worker` 生成独立的 `.output-worker/`。本机可运行 `npm run worker:dev`。在根目录的 `wrangler.jsonc` 管理 D1 和 Cron 配置；运行和预演指向构建生成的 `.output-worker/server/wrangler.json`，勿直接修改产物。
- 两个目标均先生成路由树，再进行类型检查和首屏脚本预算检查。Node 使用 `tsconfig.json`，Workers 使用 `tsconfig.worker.json`。两者的 `#tenon/runtime` 分别指向对应的运行时入口，与 Vite 的构建模式一致。添加或删除模块后重新构建。构建产物、缓存和路由树不随 CLI 分发。

## 页面与会话

路由在 `src/routes/` 下逐页声明。文件名里的 `{-$locale}` 对应可选语言段。英文使用无前缀地址，简体中文使用 `/zh`。未知语言、停用模块、隐藏页面和无权限的后台入口都返回 404。兜底路由只处理未匹配地址。

- 公开页面使用 `pageLoader` 和 `routeHead`。[项目自有页面](presets.md#自有业务模块)在 `src/contracts/project.json` 中登记 `routes`，通过 `publicPages` 声明可索引页面的双语标题与摘要。站内链接使用 `src/ui/navigation.tsx` 导出的 `Link`，传递无前缀路径。切换语言时保留查询参数和锚点。
- 私有页在 `beforeLoad` 调用 `requireAccount`，读取请求中的会话。未登录访客跳转登录页，回跳路径只保留允许的定位参数。各业务接口独立检查权限与资源归属。
- 服务端从当前请求直接加载数据，浏览器水合时复用同一份快照。站内导航和刷新通过 `GET /api/session?page=/zh/account` 获取目标视图，后台会传递当前分区和浏览器时区偏移。仅后台概览读取转化与趋势统计。操作成功后只刷新当前视图，表单使用 `<Send operation="account.update">` 或 `useUi('account.update')` 读取对应的提交状态。
- 公开页面预载匹配的路由代码并流式发送正文。Node 默认允许不带身份、查询串、来源信息及个性偏好的公开 GET 响应共享缓存 60 秒。Workers 默认返回 `private, no-store`。只有按[部署指南](deployment.md)配置旁路规则后才可启用 `TENON_SHARED_HTML=true`。会话、隐私选项和设置 Cookie 的响应都禁止共享缓存。配置反向代理时应保留 `Vary`，对带 Cookie、Authorization 或来源头的请求绕过页面缓存。

## 模块入口

可选模块在各自的 `src/modules/<模块名>/ui.tsx` 按 `ModuleUi` 契约提供导航、账户入口、首页和后台菜单。组件实现在同模块的 `ui/` 目录。模块专属路由文件和页面组件分别登记在 `src/contracts/modules.ts` 的 `entries` 和 `files`。管理面板与用户工具按需加载。生成脚本按已安装模块写入 `src/ui/modules.gen.ts`，新增路由或调整模块后执行 `node scripts/generate-modules.mjs` 和 `npm run typecheck`。不要手工修改生成文件。

界面主题、组件分层与控件约定见[界面开发](ui.md)。验证范围见[验证手册](testing.md)。
