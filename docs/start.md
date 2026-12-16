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
- `src/routes/api.$.ts` 使用 Start 服务端 GET 和 POST 路由，保留原始请求体供支付验签。`src/routes/sitemap[.]xml.ts` 直接调用共享站点地图。`src/routes/$.tsx` 调用服务端函数生成公开元数据，文章支持无脚本正文。交互页面使用 Start 自己的路由上下文和共享 React 组件，用户状态仅通过同源 API 获取。

## 验收

默认 studio 预设下先构建，再执行以下命令。浏览器验收使用根项目的 Playwright，需先安装 Chromium 或指定 PLAYWRIGHT_CHANNEL 为 chrome。

```sh
npm test --prefix adapters/start
npm run test:e2e --prefix adapters/start
```

第一条启动独立本机沙盒，复用 HTTP 业务验收，检查公开文章、私有页面索引、图标和站点地图。第二条在 4194 端口运行浏览器验收，覆盖注册、创作、下载、支付、工单、对话、文章与后台操作。临时数据保存在 `adapters/start/.data`。
