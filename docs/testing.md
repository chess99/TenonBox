# 验证手册

验证目标是判断同一用户动作在不同入口和运行环境下是否产生同样的业务结果。所有测试都使用合成数据。不要在测试进程里配置商户凭据、生产数据库或真实通知地址。

## 生成项目自测

首次运行执行 `npm ci` 和 `npx playwright install chromium`。随后依次执行 `npm run check:arch`、`npm test`、`npm run build` 和 `npm run test:e2e`。只验证核心流程可执行 `npm run test:e2e -- tests/core.spec.ts`。测试服务每次使用新的本机沙盒目录。各浏览器文件可单独运行，共用测试管理员，可用 `TENON_E2E_ADMIN_PASS` 设置本次运行的沙盒口令。

| 安装范围 | 单测与集成测试 | 浏览器场景 |
| --- | --- | --- |
| 核心 | 领域权限、账户、会话、角色、通知投递、设置、存储、数据库与备份 | `core.spec.ts` 注册登录、公共页面、收件箱、账户设置、后台授权、语言和主题 |
| billing | 订单、履约、支付渠道、并发记账和兑换 | `billing.spec.ts` 套餐、购买、历史订单、扫码和后台分页 |
| ai | 任务与对话、模型协议、对象存储 | `ai.spec.ts` 访客创作、历史会话、失败恢复和下载 |
| content | 发布、检索、元数据与访问控制 | `content.spec.ts` 搜索、翻页、编辑、关联阅读和站点地图 |
| support | 工单隔离与权限 | `support.spec.ts` 提交、后台筛选和长工单 |
| agents | 令牌、审批和 MCP 权限 | `agents.spec.ts` 令牌翻页、筛选与撤销 |
| showcase、affiliate | 投稿审核、佣金、提现、邀请码补齐及跨模块通知 | 在相关模块启用时检查移动页面 |

模块独占测试在 `src/contracts/modules.ts` 中随模块登记。`remove` 会移除相应文件，`disable` 保留文件，按功能开关跳过不适用的场景。表结构测试按安装清单核对，停用功能仍保留表。发行仓库另有 `src/platform/cli.test.ts`、`tests/acceptance.mjs`、`tests/matrix.mjs`、`tests/presets.mjs`、`tests/upgrade-history.mjs` 和 `tests/worker-payments.mjs`，生成项目不分发这些发行验收文件。

## 发行仓库发布前检查

使用 Node.js 24.12 或更高版本。从仓库根目录为根工程、`adapters/start` 和 `adapters/next` 分别按锁文件安装依赖。准备 Playwright Chromium 或设置 `PLAYWRIGHT_CHANNEL=chrome` 使用本机 Chrome。发行仓库 CI 在独立的 `presets` 任务中安装这三套依赖并运行裁剪矩阵。

```sh
npm run check:arch
npm run build
npm test
node --import tsx tests/upgrade-history.mjs
node tests/worker-payments.mjs
node tests/matrix.mjs sqlite d1
npm run test:e2e
node tests/presets.mjs
npm run build --prefix adapters/start
npm test --prefix adapters/start
npm run test:e2e --prefix adapters/start
npm run build --prefix adapters/next
npm test --prefix adapters/next
npm run test:e2e --prefix adapters/next
npx wrangler deploy --dry-run --outdir .data/worker
git diff --check
```

## 架构检查

`npm run check:arch` 检查领域层和前端层的导入、Workers 两个入口的本地依赖闭包、分发文件和疑似泄露的私钥或令牌。类型导入、再导出和动态导入都参与检查。受检查的代码中，动态导入须使用可静态读取的路径字面量。凭据诊断只报告位置，不回显内容。

发行仓库新增源码或文档时更新 `cli/files.mjs`。完整发行检查所有适配器、7 个模块、43 张表（含 17 张核心表）、89 个领域操作和 13 个路由入口。生成项目按 `.tenonbox.json` 检查分发文件、指纹范围、模块依赖及功能开关。可自行增加文件、表、操作和路由，无需登记到发行清单。新增代码仍须遵守分层约束，两种数据库的表、列和外键须一致。门禁按 `src/contracts/modules.ts` 检查受管模块的实现、重复声明和跨模块外键。

## 构建与首屏脚本

`src/platform/cli.test.ts` 按 `.dockerignore` 的包含和排除顺序在临时目录重建默认镜像的构建上下文，确认其中没有 CLI、适配器和测试文件。测试连接本机依赖，执行类型检查、服务端编译、Vite 生产构建和入口预算检查。实际镜像构建由发行仓库 CI 的 Docker 任务执行。

`scripts/check-bundle.mjs` 从客户端入口递归解析静态导入和再导出，按文件去重，累计原始字节和逐文件 gzip 字节。动态导入只在页面实际预加载对应脚本时计入该页预算。

| 检查范围 | 原始上限（字节） | gzip 上限（字节） |
| --- | ---: | ---: |
| Vite 入口及静态依赖 | 360,000 | 120,000 |
| Start 入口及静态依赖 | 415,000 | 140,000 |
| Start 单页脚本和模块预加载的静态依赖 | 445,000 | 150,000 |

单页预算检查 `/docs`、`/admin`、`/studio` 和已启用的 `/blog`、`/pricing`。[Start 验收](start.md#验收)另检查默认产品的 11 个公开地址。先核对原始响应的标题、正文、规范链接、分享元数据和 JSON-LD，再关闭 JavaScript，以 1440 和 375 像素宽度检查可见内容与横向溢出。开启脚本后检查英文、深色主题、水合错误和各页实际请求的脚本，包括映射到产品首页的 `/`。

## 预设与生命周期

`node tests/presets.mjs` 在 `.data/presets-*` 下生成项目，逐一核对模块源码与测试、依赖和锁文件、指纹清单、工作流及 CLI 更新计划，再运行架构检查。Start 和 Next.js 直接从完整仓库生成，分别链接根目录和对应适配器的依赖。每次启动沙盒都选择本机空闲端口。脚本退出时清理本次创建的临时目录。

| 入口 | 生成组合 | 运行检查 |
| --- | --- | --- |
| Vite | 五个预设，另加纯内容站、最小项目加 AI、创作站去工单 | 类型检查、服务端编译、Vite 构建、注册和 SQLite 实表检查 |
| Start | `minimal`，同目录加装 `billing` 后复测 | 基础 6 页，加装后恢复定价文件路由并验证 7 页，禁用脚本核对三个套餐 |
| Start | `content --without billing,showcase` | 9 页，含博客、中文文章 Markdown 正文及案例，检查未请求计费和创作脚本 |
| Start | `studio --without support` | 11 页，核对工单文件已移除，运行剩余单测 |
| Next.js | `minimal`、`content --without billing,showcase` | 两次生产构建和生成项目沙盒检查 |

各适配器在生成目录执行对应的构建和测试脚本。Start 会先生成路由树，再核对入口预算、类型和服务端渲染。Next.js 核对匿名状态、接口、站点地图、私有页索引规则和静态资源。完整 HTTP 业务验收和两套适配器的端到端测试在发行仓库单独运行。

Vite 逐项检查首页、后台汇总、工作区、已安装模块写入、OpenAPI 和缺失模块的拒绝响应。最小项目添加自定义页面后运行单测和核心浏览器用例。随后注册两名用户，停服加装计费与推广，重新构建并连接原库，验证旧账户购买、三人的邀请码及新用户付款返佣。移除工单的创作站也会运行剩余单测。

`src/platform/cli.test.ts` 交叉检查三种框架与 `sqlite`、`pg`、`d1` 生成的九份工作流，核对适配器路径、PostgreSQL 服务和 Wrangler 打包步骤。另测旧测试文件迁移、依赖冲突、只读预演、本地修改保护和升级冲突。文章场景在真实库写入历史行，依次停用、启用、离线移除、恢复模块，重新初始化后检查原记录。

发行验收 `node tests/worker-payments.mjs` 从本项目 Workers 配置读取实际入口、兼容日期及标志，在本地 workerd 中运行正式模式的结账路径，所有出网请求由合成商户截获。正确的 API 响应应能创建会话，307 跳往其他主机则必须中止。合成付款入账后，测试模拟商户已接受全额退款但响应丢失，销毁 workerd 并重新打开原 D1；核实只发出一次退款请求，查回成功才冲销积分和佣金，重复核对不会再记账。未验证真实商户或远端部署。

### 升级与迁移回归

`node --import tsx tests/upgrade-history.mjs` 从本仓库的固定提交 `e1e8b13` 导出旧代码，在空白 SQLite 文件及本地 D1 中实际注册、购买、兑换和发布，再用当前代码打开同一数据库。核对历史会话、订单、账本、佣金和已用/未用兑换码，最后二次初始化确认迁移没有重放。运行需要 Git、tar 和包含该提交的本地历史，无需数据库 URL；不切换工作树、不启动公网服务，也不读取线上数据。D1 在本地绑定运行；完整 Workers HTTP 入口由数据库矩阵单独覆盖。

- `inspect` 核对四类文件、修改和缺失路径。`upgrade check`、`upgrade plan` 和 `upgrade apply --dry-run` 应给出相同计划。双方修改同一受管文件时整批停止。初始文件和自建文件保持原样。应用后用 `upgrade verify` 检查完整性，旧清单转为格式 2 后不应含初始文件指纹。
- `src/platform/cli.test.ts` 比较旧库执行 `npm run db -- status` 和 `npm run db -- migrate --dry-run` 前后的文件字节，再执行两次 `npm run db -- migrate` 核对首次登记和重复执行结果。
- `src/platform/db/schema.test.ts` 在 SQLite 和本地 D1 检查新库、缺少 `schema_migrations` 和历史列的旧库，核对回填结果与时间戳。去掉 `agents` 后只保留工作区和角色两项迁移。

## 本机验收

已有桌面 Chrome 时可省略安装 Chromium，PowerShell 里设置 `$env:PLAYWRIGHT_CHANNEL = "chrome"`。浏览器测试默认独占本机 4186 端口，不复用旧实例。端口已被占用时，可用 `TENON_E2E_PORT` 指定其他空闲端口。失败截图和跟踪文件位于 `.data/e2e`，可能包含本机沙盒链接，勿公开。

数据库验收会启动独立服务进程。D1 使用 Wrangler 的本地模拟器并隔离持久化目录。PostgreSQL 可设置环境变量 `TEST_POSTGRES_URL` 后执行 `node tests/matrix.mjs pg`，只允许连接专用的空白测试库。运行器检测到已有应用状态表会退出，运行后保留测试数据以便复核。每次重测应换用新数据库。

`npm test` 在安装计费模块后运行 `src/platform/concurrency.test.ts`。下述完整场景还需要 AI、推广和令牌模块。每种数据库用独立沙盒，50 次同钱包预占须有 10 次成功、40 次积分不足，20 个不同幂等键确认订单只入账和返佣一次，退款与任务结算竞争后按已消费金额核对净余额，30 人抢 5 个兑换名额时核对获奖账户与数据库明细。测试输出从发起 50 个 HTTP 请求到收齐响应的耗时，不含注册和数据库初始化。D1 使用不持久化的本地绑定。除单实例基线外，另开 8 个独立数据库包装和 API 实例，共享该绑定并各自管理内存队列，重复同钱包 50 并发，核对余额、预占、批次、账本和任务数。设置 `TEST_POSTGRES_URL` 时，另在随机临时模式中运行同一套测试，结束后清理该模式。

发行仓库 CI 的单测和黑箱验收共用一个专用 PostgreSQL 数据库。`schema.test.ts` 与 `concurrency.test.ts` 各自创建随机 schema，连接池限定 `search_path` 并核对 `current_schema()`。两组用例均在 `finally` 中执行 `DROP SCHEMA … CASCADE`。单测后检查 `public` 仍为空，再运行 `node tests/matrix.mjs sqlite pg d1`。

## 履约、通知和派发恢复回归

- `src/domain/billing.test.ts` 注册随订阅发放兑换码的处理器。在发码和撤码时分别注入异常，核对订单、订阅、积分和兑换码一起回滚。重放成功回执只产生一次履约。
- `src/platform/affiliate.test.ts` 使用内存数据库和两个通知渠道，逐项核对六类事件。预演、单独写审计、重复幂等键、重复回执及结算失败都不得增加投递记录。`src/platform/core.test.ts` 另用模拟网络验证结构化字段、实体归属、签名、重投编号和旧版空载荷兼容性。
- `src/providers/models.test.ts` 在内存数据库启用正式模式，以模拟网络完成派发，在第二次写事务前中断。推进时钟至 300 秒和 3600 秒，再分别多走 1 毫秒，核对派发次数、轮询方法、失败状态、释放流水与积分批次。重复维护不得再次退回积分。

## 订单、文章和个人历史回归

- `src/platform/billing.test.ts` 先创建待付月单，再连续创建 105 笔一次性订单。再次订阅须复用原订单，按编号查询、分页末页和支付状态一致。跨账户读取须返回 404。
- 通过发布操作写入 51 篇各 50,000 字的文章。分别按匿名、普通用户和管理员身份读取 `/api/state`，对响应体的 UTF-8 字节数断言 `< 16 × 1024`。以末尾标记搜索正文，核对摘要未包含该标记，详情逐字匹配。
- 普通用户和管理员各生成 20 首沙盒音乐，检查状态响应小于 16 KiB，按需读取 WAV 文件头和 SVG 正文，并验证会话、归属及格式限制。
- 同一对话完成 101 轮，再加入 100 个会话，核对首轮原文、标题和末页。创建 101 个有效令牌，从末页撤销最早一个并检查原令牌返回 401。
- 个人历史各写入 110 条，验证首页、跨页、空页、总数、到期流水、对话隔离及首尾工单的 55 条消息。浏览器用例另覆盖历史订单继续支付、扫码手动刷新和自动轮询、长工单跨页、文章翻页、关联阅读和编辑。扫码渠道由浏览器模拟，入账使用本机沙盒。

## 验收范围

| 入口 | 核心断言 |
| --- | --- |
| `npm test` | 记账、到期和退款，权限与生命周期，外部协议模拟，脚手架与持久化 |
| `tests/acceptance.mjs` | HTTP 注册、用户隔离、并发支付、佣金撤回、任务预占和退回、订阅取消、博客、工单、付费审核、兑换竞争 |
| `tests/acceptance.mjs` 的 MCP 用例 | 令牌只看到授权工具，预览没有副作用，人工批准后发放积分，撤销令牌立即生效 |
| `tests/*.spec.ts` | 浏览器保留访客输入，完成注册与创作，下载并打开作品，移动端布局，购买与工单，语言与主题记忆，对话历史与删除，中文文章搜索与服务端元数据 |
| `tests/presets.mjs` | 三种框架的裁剪、构建和沙盒验证，Vite 与 Start 的加装回归 |
| Wrangler dry run | 只生成 Worker 发布包并检查绑定，不向线上部署 |

根目录验收数据以默认 studio 产品为基准。定制功能后同步调整产品级验收场景。预设测试复用上级目录的依赖和编译器，独立分发时还应把生成目录放在其他位置执行一次 `npm ci` 和 `npm run build`。

## 真实服务验收

协议测试使用受控返回值，可重复检查签名、金额、重放、乱序、网络失败等分支。接入商户测试账号后，再核对每一笔交易在商户端、订单、积分流水、佣金和通知之间的对应关系。回调与浏览器回跳的到达顺序都要覆盖。

模型服务需核对任务提交、供应商状态、结果保存、访问权限、超时恢复和实际成本。对外提供服务前单独完成 HTTPS、密钥轮换、域名、邮件送达、备份恢复、隐私与负载验收。

MySQL 与 libSQL 当前只做协议测试，服务端连接与迁移范围见[存储与迁移](databases.md)。

## M4-C 验收记录

2026 年 12 月 18 日在 Windows、Node.js 24.12.0 和 npm 11.6.2 下执行。三个入口的端到端测试均使用 Chrome，根工程设置了 `TENON_E2E_PORT=31895`。

| 验收对象 | 本机结果 |
| --- | --- |
| 架构检查 | 214 个分发文件、7 个模块、34 张表、50 条外键、66 个操作、12 个路由入口 |
| 根工程单测 | 119 项通过、0 项失败、8 项跳过。6 项需要停用相应模块，2 项需要 `TEST_POSTGRES_URL`。Docker 构建上下文和九种工作流组合均通过 |
| 生产构建 | Vite、Start、Next.js 均通过。Vite 入口及静态依赖为 340,883 B，gzip 112,459 B。Start 为 401,851 B，gzip 132,571 B |
| HTTP 验收 | Node SQLite、Wrangler 本地 D1、Start 和 Next.js 各通过 15 项，均含父测试 |
| Chrome 端到端 | Vite、Start、Next.js 各通过 17 项 |
| 预设与加装 | Vite 8 种、Start 3 种、Next.js 2 种生成组合全部通过。Vite 加装计费与推广、Start 加装计费后复测通过。去工单的 Vite 和 Start 各有 105 项单测通过、8 项跳过 |
| Start 公开页 | 完整项目通过 11 页。裁剪矩阵中最小项目、加装计费、纯内容站和去工单创作站依次通过 6、7、9、11 页 |
| Workers 打包预演 | Wrangler 4.173.1 识别 DB 和 ASSETS 绑定，报告 453.95 KiB，gzip 110.32 KiB |

本次未连接 PostgreSQL，未构建或运行 Docker 镜像，未部署远端 Worker。数据库工作流检查、Docker 构建上下文测试和本机 D1 验收的覆盖范围见上文。

### 上线前仍需复核

支付商户、OAuth、邮件、对象存储、推理模型、客服、统计和机器人通知使用本机沙盒、协议样例或模拟网络进行开发验证。没有真实扣款、推理费用、远程消息投递或生产环境发布。每种渠道的具体条件见 [服务商说明](providers.md)、[人民币收款](domestic.md)、[通知与认证](platform.md) 和 [凭据管理](settings.md)。

当前版本侧重小型独立站。管理员完整列表的响应体随历史记录增长，生产环境定时检查超时任务。已验证的站点管理员可在订单详情核对并办理 Stripe 全额退款；其他渠道仍由商户端处理。未提供部分退款、自动催收、线下佣金自动打款或任意模型工作流转换。部署前应按真实并发量、订单历史和模型耗时独立压测。
