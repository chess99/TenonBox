# Next.js App Router 适配器

可选入口位于 `adapters/next`，使用独立的 Next.js 16、React 19、TypeScript 配置和依赖锁文件。产品源码仍在根目录的 `src` 中。根项目的 Vite、Node 与 Workers 构建无需安装适配器依赖。

## 新项目

从包含适配器的发行目录执行以下命令。省略 `--framework next` 时只分发默认项目文件。与 [产品预设](presets.md) 搭配使用时，`--preset` 仍决定首页和可用模块。

```sh
node cli/tenonbox.mjs create ../my-site --framework next --preset studio
cd ../my-site
npm ci
npm ci --prefix adapters/next
npm run dev --prefix adapters/next
```

使用完整仓库时直接从两条安装命令开始。开发默认访问 [本机 3000 端口](http://127.0.0.1:3000/)，仅允许本机沙盒。可追加 `-- -p 3100` 更改端口。根目录原有的 `npm run dev` 仍启动 Vite。已有项目可在新版发行目录使用 `node cli/tenonbox.mjs check --dir ../my-site --framework next` 预览，确认后使用同参数的 update 追加适配器。后续升级从指纹清单读取框架选择。

## 生产构建

```sh
npm run typecheck --prefix adapters/next
npm run build --prefix adapters/next
npm start --prefix adapters/next
```

生产默认关闭沙盒，使用 [账户和运行时配置](platform.md) 中的变量。设置与公开站点相符的 HTTPS APP_URL。Next.js 工作目录为 `adapters/next`，默认 SQLite 数据位于该目录的 .data，切换运行入口共用数据库时请指定绝对路径 TENON_DATA_DIR 或相同的 DATABASE_URL。使用独立的生产库和沙盒库，勿让两个环境共用同一目录。服务进程读取环境变量和适配器目录内的 Next.js 环境文件。只有明确可公开的值才能使用 NEXT_PUBLIC_ 前缀。

- 默认启动脚本仅监听本机。经可信反向代理部署时，由代理覆盖 X-Real-IP 并阻止客户端绕过代理，再设置 TENON_TRUST_PROXY=true 以按该地址限流。默认关闭此选项，应用实例共享 IP 限流配额。
- 适配器使用常驻 Node.js 24.12 或更新进程，共用数据库适配器、通知定时器和业务事务。适合使用持久卷或外部数据库的 Node 部署。按需冻结进程的平台不能保证定时投递，临时文件系统也不能持久化 SQLite。
- 部署保留项目根目录、public、根运行时依赖和适配器的生产构建及依赖。默认 Dockerfile 打包的是 Vite + Node 入口。Next.js 使用 webpack 构建，数据库连接由共享服务入口按需初始化。
- `app/[[...route]]/page.tsx` 使用服务端 generateMetadata 生成站点标题、规范地址、索引规则和 Open Graph，文章在无脚本模式提供可读正文。交互界面在浏览器加载，继续使用同一个 TanStack Router。服务端不会把账户状态嵌入 HTML。
- `app/api/[...path]/route.ts` 直接将请求交给平台 API，保留原始请求体用于回调验签。站点地图、图标和 robots.txt 使用独立路由。公开资源通过固定文件名读取根目录 public。

## 验收

生产构建完成后执行以下命令。浏览器测试使用根项目的 Playwright，可先执行 `npx playwright install chromium`，或将 PLAYWRIGHT_CHANNEL 设为已安装的 chrome。

```sh
npm test --prefix adapters/next
npm run test:e2e --prefix adapters/next
```

两者均启动独立的本机 Next.js 进程和 SQLite 沙盒。第一条由 `adapters/shared/verify.mjs` 选择空闲端口，在生成项目中验证沙盒、接口、站点地图、私有页面与静态资源。发行仓库还执行 HTTP 业务验收并核对文章元数据和无脚本正文。第二条按安装模块运行桌面和移动端操作测试，占用本机 4193 端口。生成的临时数据位于 `adapters/next/.data`。

Next.js 通过 `app/[[...route]]/page.tsx` 共用页面入口。发行仓库的[预设测试](testing.md#预设与生命周期)会分别生成 `minimal` 和仅保留 `content` 的项目，在各自目录执行架构检查、Next.js 生产构建和沙盒测试。
