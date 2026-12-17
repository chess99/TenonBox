# TanStack Start 运行入口

`adapters/start` 使用独立的 TanStack Start、React、Vite 和 TypeScript 配置。根工程仍可直接构建 Node 或 Workers。应用页面、账户、操作、权限及数据库逻辑均读取根目录中的产品源码。

## 启动项目

从包含适配器的发行目录执行。已有完整仓库时跳过前两行。使用 Node.js 24.12 或更新版本。

```sh
node cli/tenonbox.mjs create ../my-site --framework start --preset studio
cd ../my-site
npm ci
npm ci --prefix adapters/start
npm run dev --prefix adapters/start
```

开发服务默认监听 [127.0.0.1:3100](http://127.0.0.1:3100/)。本机沙盒允许直接预览邮件链接，请勿对外开放。生成项目时可更换 [产品预设](presets.md)。不指定框架时 CLI 跳过所有适配器，选择 start 时只包含 Start 和通用的 `adapters/shared`。已有默认项目可从新版发行目录执行 `node cli/tenonbox.mjs check --dir ../my-site --framework start` 预览，再用相同参数执行 update。后续升级从指纹清单识别框架。

## 生产运行

```sh
npm run build --prefix adapters/start
npm start --prefix adapters/start
```

构建会生成路由树、客户端静态资源及服务端入口，然后执行严格的 TypeScript 检查。生成的 `src/routeTree.gen.ts` 不进入版本库。首次独立运行类型检查前先执行 build 或 dev。生产默认监听 127.0.0.1:3100，可用 HOST 和 PORT 调整。运行时保留 `adapters/start/dist`、`serve.mjs`、适配器与根项目的生产依赖。

- 服务端环境遵循 [平台配置](platform.md) 与 [数据库说明](databases.md)。生产显式设置 HTTPS 公开地址 APP_URL、管理邮箱和邮件发送配置，并确保关闭沙盒。默认 SQLite 位于适配器工作目录的 .data。切换运行入口时可用绝对路径 TENON_DATA_DIR 或统一的 DATABASE_URL 连接同一环境的持久库。
- 服务实例默认共享来源地址限流；若部署在受控的反向代理后，代理必须覆盖 X-Real-IP 且禁止绕过代理。在此前提下启用 TENON_TRUST_PROXY=true，按真实来源地址限流。
- 生产入口 `serve.mjs` 负责静态资源和 Node HTTP 监听，其余请求交给构建生成的 Start 服务。采用常驻 Node 进程，数据库连接和通知定时器在首次请求时初始化。临时文件系统无法保证 SQLite 持久性，可能被冻结的进程也无法保证定时投递。
- `src/routes/api.$.ts` 使用 Start 服务端 GET 和 POST 路由，保留原始请求体供支付验签。`src/routes/sitemap[.]xml.ts` 直接调用共享站点地图。

## 路由和首屏

首页、文档、帮助、更新日志和法律页面使用独立文件路由。博客、文章、案例、定价和展示页随所属模块分发。账户和后台等交互页面由 `src/routes/$.tsx` 接管，搜索引擎指令为 `noindex,nofollow`。未匹配的页面和不存在的文章返回 404。

页面加载器通过 GET 服务端函数按路由读取匿名视图。定价页加载在售方案，发现页加载前 12 个已通过的项目，博客列表和文章页分别加载摘要和正文。首页按产品预设指向的路由取数。启用数据库凭据管理后，服务端与 `/api/state` 共用支付和模型能力的解析规则，页面只接收公开字段。

根路由保留共享外壳，浏览器接管后从同源 `/api/state` 刷新会话、权限和个人记录。发现页复用服务端首屏，搜索和翻页时请求 `/api/showcase`。服务端输出简体中文。语言和主题偏好在客户端恢复。

服务端等待 React 完成当前视图与 Markdown 的渲染后再发送 HTML，禁用脚本时可以直接阅读。冷启动会等待本页的动态导入。页面标题、规范链接、分享元数据和 JSON-LD 由同一份公开数据生成。

## 验收

先构建，再执行以下命令。浏览器验收使用根项目的 Playwright，需先安装 Chromium 或指定 PLAYWRIGHT_CHANNEL 为 chrome。

```sh
npm test --prefix adapters/start
npm run test:e2e --prefix adapters/start
```

第一条通过 `adapters/shared/verify.mjs` 为两个本机沙盒分别选择空闲端口和 SQLite 目录。第一个在生成项目中检查接口、图标、站点地图和私有页面，在发行仓库中执行完整 HTTP 业务验收。第二个检查原始 HTML、关闭脚本后的桌面和手机布局、英文深色模式水合及实际脚本请求。第二条命令在 4194 端口按安装模块运行浏览器验收。临时数据保存在 `adapters/start/.data`。

默认 `studio` 检查 11 个公开地址。基础页面为 `/`、`/docs`、`/help`、`/changelog`、`/privacy` 和 `/terms`。启用 `content` 后增加 `/blog`、一篇新发布的中文文章和 `/cases`，核对列表链接以及 Markdown 标题和加粗正文。`billing` 增加 `/pricing`，检查三个默认套餐的名称和价格。`showcase` 增加 `/showcase`，用 13 份已通过的投稿检查首屏、翻页和搜索，并排除未公开内容。`/docs`、`/pricing` 和 `/privacy` 的 HTML 各须小于 100 KiB，且不含投稿正文。

构建和验收使用 `scripts/check-bundle.mjs` 统计入口和静态依赖。验收还会沿 HTML 脚本与模块预加载标签检查依赖，排除无关的后台、创作、对话和账单代码。压缩大小按文件使用 Node gzip 计算后求和，与 Vite 的压缩估算略有差异。

| 检查范围 | 原始上限（字节） | gzip 上限（字节） |
| --- | ---: | ---: |
| Vite 入口 | 360,000 | 120,000 |
| Start 入口 | 415,000 | 140,000 |
| Start 博客、定价、文档及匿名后台和作品库各页初始脚本 | 445,000 | 150,000 |
