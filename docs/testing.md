# 验证手册

`npm run typecheck` 在生成路由后检查 Node 和 Worker 两个入口。Worker 检查按 `tsconfig.worker.json` 建立 TypeScript 程序，并识别第三方类型声明间接引入的隐式 Node 全局，例如 `process` 和 `Buffer`。对象属性和同名局部变量不会被拒绝。

`npm run check:arch` 检查模块依赖及分层、项目权限与列表声明、产品配置、路由和数据库结构。静态双语门禁覆盖平台、服务商、模块与领域中可提取的错误字面量、返回值和通知失败原因。动态用户输入、数据库约束和 CLI 诊断不参与翻译。单独运行 `node scripts/check-messages.mjs` 查看词条覆盖情况。


验证目标是判断同一用户动作在不同入口和运行环境下是否产生同样的业务结果。所有测试都使用合成数据。不要在测试进程里配置商户凭据、生产数据库或真实通知地址。

仓库根目录、`docs` 和 `skills` 中的维护文档由 `npm run check:docs` 核对相对链接与章节锚点。应用内的绝对路由通过浏览器和站点地图核验。

## 按修改范围选择测试

| 改动 | 命令 | 范围 |
| --- | --- | --- |
| 只改纯业务规则 | `npm run test:domain` | 核心和业务目录内的领域测试 |
| 调整自己站点的功能和页面 | `npm test`、`npm run build`、`npm run test:e2e` | 当前产品配置 |
| 维护模板或跨模块改动 | `npm run verify:all` | 隔离副本启用全部功能，运行架构、单测、双构建、浏览器和真实运行时专项，不修改工作区配置 |

完整验收需要 Chromium 或下方指定的浏览器和本机可用的回环端口。若要验证 PostgreSQL，提供专用的 `TEST_POSTGRES_URL` 和 `TEST_AUTH_POSTGRES`。验收不应传入生产凭据。

## 隔离运行环境

Playwright 服务器、数据库 CLI 写入测试和黑箱矩阵从[系统环境白名单](../tests/host-environment.mjs)开始组装环境。测试服务使用回环地址和独立数据目录，避免继承本机的 Turso 地址、OAuth 账号或生产路径。PostgreSQL 验收仍须使用专用测试库。

D1 单测通过 [localD1](../tests/local-d1.ts) 给每个场景创建独立的 Miniflare 实例。它只在回环地址运行，使用临时存储，无需 Wrangler 账号，也不会读取开发机上的绑定或远程数据库。构建后的 Worker 另用真实 HTTP 入口验收。

## 本地开发自测

首次运行执行 `npm ci` 和 `npx playwright install chromium`。随后依次执行 `npm run check:arch`、`npm test`、`npm run build` 和 `npm run test:e2e`。只验证核心流程可执行 `npm run test:e2e -- tests/core.spec.ts`。测试服务每次使用新的本机沙盒目录。各浏览器文件可单独运行，共用测试管理员，默认每次运行生成随机口令。可用 `TENON_E2E_ADMIN_PASS` 设置本次运行的沙盒口令。

| 功能 | 单测与集成测试 | 浏览器场景 |
| --- | --- | --- |
| 核心 | 领域权限、账户、会话、角色、通知投递、设置、存储、数据库与备份 | `core.spec.ts` 注册登录、公共页面、收件箱、账户设置、后台授权、语言和主题 |
| billing | 订单、履约、支付渠道、并发记账和试用 | `billing.spec.ts` 套餐与订单，`rights.spec.ts` 试用，`stripe-refund.spec.ts` 退款，`business-insights.spec.ts` 台账与报表 |
| redeem | 限额、活动、并发领取、权益凭据和撤销 | `billing.spec.ts` 单码管理，`rights.spec.ts` 批次预览与签发 |
| ai | 任务与对话、模型协议、对象存储 | `ai.spec.ts` 访客创作、历史会话、失败恢复和下载 |
| content | 发布、检索、元数据与访问控制 | `content.spec.ts` 搜索、翻页、编辑、关联阅读和站点地图 |
| support | 工单隔离与权限 | `support.spec.ts` 提交、后台筛选和长工单 |
| agents | 令牌、审批和 MCP 权限 | `agents.spec.ts` 令牌翻页、筛选与撤销 |
| showcase | 投稿审核、支付履约和展示状态 | `showcase.spec.ts` 投稿和审核 |
| affiliate | 佣金、提现、邀请码补齐及跨模块通知 | `affiliate.spec.ts` 推广和提现 |

模块单测放在 `src/modules/<模块名>/` 下的相应实现层，浏览器场景放在 `tests/`。功能开关决定哪些业务测试适用。表结构测试覆盖所有表，停用功能仍保留表。

## 发布前检查

使用 Node.js 22.22+（22 LTS）或 24.12+。从根目录执行 `npm ci`。准备 Playwright Chromium，或设置 `PLAYWRIGHT_CHANNEL=chrome` 使用本机 Chrome。

```sh
npm run doctor
npm run check:docs
npm run check:arch
npm run typecheck
npm run build
node tests/production-start.mjs
npm run worker:dry-run
npm test
node tests/worker-payments.mjs
node tests/matrix.mjs sqlite d1
npm run test:e2e
node tests/project-module.mjs
node tests/start-gate.mjs node .output/server/index.mjs
node tests/start-gate.mjs d1 .output-worker/server/wrangler.json
node tests/start-gate.mjs node .output/server/index.mjs --identity
node tests/start-gate.mjs d1 .output-worker/server/wrangler.json --identity
git diff --check
```

推广、跨页邀请与来源归因需要启用 `affiliate`。维护模板时用 `npm run verify:all` 在开启相应模块的副本运行 `--acquisition` 和其他专项。

## 架构检查

`npm run check:arch` 检查领域层和前端层的导入、Workers 运行时与 Cron 等入口的本地依赖闭包、模块契约和疑似泄露的私钥或令牌。类型导入、再导出和动态导入都参与检查。受检查的代码中，动态导入须使用可静态读取的路径字面量。凭据诊断只报告位置，不回显内容。

新增源码、测试或文档后直接运行检查。`src/contracts/modules.ts` 与 `src/contracts/project.json` 声明业务依赖、操作、受功能开关控制的路径和表。检查会核对跨模块导入、操作实现、重复声明、路由以及两种数据库的表、列与外键。

## 构建与首屏脚本

`src/platform/cli.test.ts` 按 `.dockerignore` 的包含和排除顺序在临时目录重建默认镜像的构建上下文，确认其中没有 CLI、适配器和测试文件。测试连接本机依赖，执行 Nitro Node 构建、类型和脚本预算检查，并核对启动文件。[生产启动测试](../tests/production-start.mjs) 用临时生产环境验证迁移预演、空库初始化、重复执行、真实 HTTP 读取与重启。CI 的 Docker 任务分别构建迁移镜像与服务镜像，在无外网连接的容器中用同一份临时卷做启动检查。

`scripts/check-bundle.mjs` 从客户端入口递归解析静态导入和再导出，按文件去重，累计原始字节和逐文件 gzip 字节。动态导入只在页面实际预加载对应脚本时计入该页预算。

| 检查范围 | 原始上限（字节） | gzip 上限（字节） |
| --- | ---: | ---: |
| Start 入口及静态依赖 | 415,000 | 140,000 |
| Start 单页脚本和模块预加载的静态依赖 | 445,000 | 150,000 |

公开页行为由 `tests/start-gate.mjs` 分别启动 Node 服务和本机 workerd 沙盒验证，不把 Node 渲染结果推定为 Worker 结果。

## 业务定制与开关

`node tests/project-module.mjs` 在独立副本中增加评价业务、双语路由和嵌套表，验证权限、查询、迁移、MCP 和备份恢复。`src/platform/cli.test.ts` 还会在独立目录修改品牌和开关，验证停用时的首页回退、接口可见性与历史数据恢复。

`node tests/worker-payments.mjs` 从本项目 Workers 配置读取实际入口、兼容日期及标志，在本地 workerd 中运行正式模式的结账路径，所有出网请求由合成商户截获。正确的 API 响应应能创建会话，307 跳往其他主机则必须中止。合成付款入账后，测试模拟商户已接受全额退款但响应丢失，销毁 workerd 并重新打开原 D1；在停卖后投递迟到和重复的合成回执，核实只发出一次退款请求，查回成功才冲销积分和佣金，重复核对不会再记账。

### 数据库迁移回归

- `src/platform/cli.test.ts` 核对新库预演不建表、版本首次登记、重复执行结果及缺失登记的只读预演。
- `src/platform/db/schema.test.ts` 检查模块清单和双方言构建结果、结构漂移拒绝、D1 生产连接只读核验、触发器及跨工作区并发冲突。为 PostgreSQL 测试单独提供 `TEST_POSTGRES_URL`，身份与恢复回归还需指定本机测试库 `TEST_AUTH_POSTGRES`。

## 本机验收

已有桌面 Chrome 时可省略安装 Chromium，PowerShell 里设置 `$env:PLAYWRIGHT_CHANNEL = "chrome"`。浏览器测试默认独占本机 4186 端口，不复用旧实例。端口已被占用时，可用 `TENON_E2E_PORT` 指定其他空闲端口。失败截图和跟踪文件位于 `.data/e2e`，可能包含本机沙盒链接，勿公开。

数据库验收会启动独立服务进程。D1 使用 Wrangler 的本地模拟器并隔离持久化目录。PostgreSQL 可设置环境变量 `TEST_POSTGRES_URL` 后执行 `node tests/matrix.mjs pg`，只允许连接专用的空白测试库。运行器检测到已有应用状态表会退出，运行后保留测试数据以便复核。每次重测应换用新数据库。

`npm test` 在启用计费模块后运行 `src/modules/billing/platform/concurrency.test.ts`。下述完整场景还需要 AI、推广、兑换和令牌模块。每种数据库用独立沙盒，50 次同钱包预占须有 10 次成功、40 次积分不足，20 个不同幂等键确认订单只入账和返佣一次，退款与任务结算竞争后按已消费金额核对净余额，30 人抢 5 个兑换名额时核对获奖账户与数据库明细。测试输出从发起 50 个 HTTP 请求到收齐响应的耗时，不含注册和数据库初始化。D1 使用不持久化的本地绑定。除单实例基线外，另开 8 个独立数据库包装和 API 实例，共享该绑定并各自管理内存队列，重复同钱包 50 并发，核对余额、预占、批次、账本和任务数。设置 `TEST_POSTGRES_URL` 时，另在随机临时模式中运行同一套测试，结束后清理该模式。

CI 的单测和黑箱验收共用一个专用 PostgreSQL 数据库。`schema.test.ts` 与 `concurrency.test.ts` 各自创建随机 schema，连接池限定 `search_path` 并核对 `current_schema()`。两组用例均在 `finally` 中执行 `DROP SCHEMA … CASCADE`。单测后检查 `public` 仍为空，再运行 `node tests/matrix.mjs sqlite pg d1`。

本地 Hyperdrive 验收会初始化数据库并写入测试账号。将 `TEST_HYPERDRIVE_URL` 指向本机 PostgreSQL 的全新专用数据库（命名为 `tenon_gate_*`），只接受回环地址。执行 `npm run build:worker` 后运行 `node --import tsx tests/worker-hyperdrive.mjs`，核对 workerd 重启后读取和 SSR。云端连接池、证书与访问策略需在部署环境另行验证。

## 履约、通知和派发恢复回归

- `src/modules/redeem/domain/redemption.test.ts` 注册随订阅发放兑换码的处理器。在发码和撤码时分别注入异常，核对订单、订阅、积分和兑换码一起回滚。重放成功回执只产生一次履约。
- `src/modules/affiliate/platform/affiliate.test.ts` 使用内存数据库和两个通知渠道，逐项核对六类事件。预演、单独写审计、重复幂等键、重复回执及结算失败都不得增加投递记录。`src/platform/core.test.ts` 另用模拟网络验证结构化字段、实体归属、签名、重投编号和异常载荷隔离。
- `src/modules/ai/providers/models.test.ts` 在内存数据库启用正式模式，以模拟网络完成派发，在第二次写事务前中断。推进时钟至 300 秒和 3600 秒，再分别多走 1 毫秒，核对派发次数、轮询方法、失败状态、释放流水与积分批次。重复维护不得再次退回积分。

## 订单、文章和个人历史回归

- `src/modules/billing/platform/billing.test.ts` 先创建待付月单，再连续创建 105 笔一次性订单。再次订阅须复用原订单，按编号查询、分页末页和支付状态一致。跨账户读取须返回 404。
- 通过发布操作写入 51 篇各 50,000 字的文章。分别按匿名、普通用户和管理员身份读取 `/api/state`，对响应体的 UTF-8 字节数断言 `< 16 × 1024`。以末尾标记搜索正文，核对摘要未包含该标记，详情逐字匹配。
- 普通用户和管理员各生成 20 首沙盒音乐，检查状态响应小于 16 KiB，按需读取 WAV 文件头和 SVG 正文，并验证会话、归属及格式限制。
- 同一对话完成 101 轮，再加入 100 个会话，核对首轮原文、标题和末页。创建 101 个有效令牌，从末页撤销最早一个并检查原令牌返回 401。
- 个人历史各写入 110 条，验证首页、跨页、空页、总数、到期流水、对话隔离及首尾工单的 55 条消息。浏览器用例另覆盖历史订单继续支付、扫码手动刷新和自动轮询、长工单跨页、文章翻页、关联阅读和编辑。扫码渠道由浏览器模拟，入账使用本机沙盒。

## 验收范围

| 入口 | 核心断言 |
| --- | --- |
| `npm test` | 记账、到期和退款，权限与生命周期，外部协议模拟，产品配置与持久化 |
| `tests/acceptance.mjs` | HTTP 注册、用户隔离、并发支付、佣金撤回、任务预占和退回、订阅取消、博客、工单、付费审核、兑换竞争 |
| `tests/acceptance.mjs` 的 MCP 用例 | 令牌只看到授权工具，预览没有副作用，人工批准后发放积分，撤销令牌立即生效 |
| `tests/*.spec.ts` | 浏览器保留访客输入，完成注册与创作，下载并打开作品，移动端布局，购买与工单，语言与主题记忆，对话历史与删除，中文文章搜索与服务端元数据 |
| `tests/project-module.mjs` | 新业务的双语页面、权限、检索、数据库迁移和恢复 |
| `node --import tsx --test tests/mcp-transports.mjs`（agents + content） | 官方 SDK 客户端分别连接真实本机 HTTP 端口、子进程 stdio，验证预览、人工批准、轮换、撤销和托管指南；构建 Worker 后加环境变量 `TENON_MCP_WORKER=1`，同一官方客户端再验本地 workerd 和 D1 |
| Wrangler dry run | 只生成 Worker 发布包并检查绑定，不向线上部署 |

完整验收使用仓库默认功能配置。修改产品后按实际模块、套餐和支付渠道更新场景及断言。

## 真实服务验收

协议测试使用受控返回值，可重复检查签名、金额、重放、乱序、网络失败等分支。接入商户测试账号后，再核对每一笔交易在商户端、订单、积分流水、佣金和通知之间的对应关系。回调与浏览器回跳的到达顺序都要覆盖。

模型服务需核对任务提交、供应商状态、结果保存、访问权限、超时恢复和实际成本。对外提供服务前单独完成 HTTPS、密钥轮换、域名、邮件送达、备份恢复、隐私与负载验收。

本地文件型 libSQL 验证不代表真实托管 Turso、Hyperdrive 或远程 D1 已验证，服务端连接与迁移范围见[存储与迁移](databases.md)。

按站点启用的渠道核对[服务商配置](providers.md)、[人民币收款](domestic.md)、[通知与认证](platform.md)和[凭据管理](settings.md)。上线前按预期并发量、订单历史和模型耗时压测，并检查超时任务能否按期处理。

站点管理员通过邮箱验证后，可在订单详情办理符合条件的 Stripe、PayPal、Creem、支付宝和微信直连商户全额退款。境内纯人民币订单需核对原收款商户及资金证据，见[渠道边界](domestic.md)。不支持部分退款、自动催收、线下佣金自动打款或任意模型工作流转换。

## 页面可见性回归

默认配置与全模块配置应分别验收。全模块回归使用独立副本，明确设置 `personalApiKeys: true` 来测试个人令牌。[页面权限测试](../src/platform/page-access.test.ts)另行覆盖仅管理员开放和关闭个人访问的情形。站点关闭功能时，同时检查导航、帮助、文档、地址栏直达、会话数据和服务端操作。

| 页面 | 可见性和主要交互 |
| --- | --- |
| 首页、压缩、定价 | 访客可以比较和下载图片，更换文件失败保留上一张。保存预设检查账户、余额和实际定价，买断站不出现积分入口 |
| 注册、登录、找回、重置、邮箱验证 | 按邮件服务、邀请策略与登录状态展示可行操作。无效链接给出恢复入口，切换登录方式时保留允许的回跳目标 |
| 文档、帮助、更新日志、隐私、条款 | 模块和站点开关同步过滤主题及链接。搜索无结果可清除，隐私偏好可撤回 |
| 个人资料、安全、通知、账单、订单、积分、兑换、推广、支持 | 仅限当前账户。核对空态、历史分页、未结订单、工单深链、上传绑定与删除前确认 |
| 创作、对话、作品库、博客、文章、案例、项目展示 | 分别核对模块和站点开关。作者、编辑、访客和付费用户的操作边界由各模块单独验证 |
| API 控制台与访问令牌 | 管理员默认可用的前提是启用 agents。只有明确开放个人 API 后访客才能浏览控制台示例，个人密钥仍需登录。搜索和清除权限不应误签发凭据 |
| 运营后台 | 用只读订单角色检查后台首页、订单、用户和权限组。核对业务队列、栏目、凭据入口与管理 API 的授权一致。按商品类型检查可分配权限及停用后的历史配置 |
| 独立官网首页与上手指南 | 在中英文及 375、1440 像素下检查导航、主题、示例切换、预览弹窗和键盘返回。静态链接与发布目录执行 `node --test website/site.test.mjs` 检查 |
