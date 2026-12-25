# 项目生成和升级

使用 Node.js 22.22+（22 LTS）或 24.12+，准备 npm。需要合并双方都修改的受管文本时还需 Git。从可信的 TenonBox 发行目录执行生成命令。目标需为空或尚未创建。

```sh
node cli/tenonbox.mjs create ../my-site --preset studio
cd ../my-site
npm ci
node cli/tenonbox.mjs doctor
npm run dev
```

默认生成全功能的 `studio`。所有[产品预设](presets.md)都基于同一个 [TanStack Start 根工程](start.md)。`--framework start` 可省略。`--database sqlite|pg|d1|turso` 校验并记录目标数据库，默认 `sqlite`。该选项不创建远端资源，也不切换驱动。Node 根据环境选择 PostgreSQL、Turso 或本机 SQLite；Workers 选择 D1 或 Hyperdrive。

```sh
node cli/tenonbox.mjs create ../journal --preset content --without billing,showcase
node cli/tenonbox.mjs create ../creator --preset minimal --with ai,support --database d1
```

`--with` 先补齐依赖，`--without` 再移除指定模块。两个列表不能包含同一模块。移除 `billing` 时须同时排除仍依赖它的功能。品牌和公开开关保存在 `src/product.json`，随浏览器资源发布，请勿填入凭据。

首次创建时，`--brand` 和可选的 `--brand-zh` 会设置站点名称和 README 标题，并生成首字图标与分享图。替换正式标志请参见[品牌素材](ui.md#品牌素材)。

## 依赖与编辑器

仅实际写入且锁文件需要更新时，CLI 在临时目录用 npm 生成 `package-lock.json`，以现有锁文件保留已解析的依赖版本。依赖发生变化时执行 `npm install --package-lock-only --ignore-scripts`，不运行项目的安装脚本。首次解析需要访问 npm 仓库，缓存完整时可离线执行。只读命令和 `--dry-run` 不启动 npm，不访问包仓库，遇到依赖变化会列出 `package-lock.json` 并返回 `lockfile: "regenerate"`。计划不会验证这些依赖能否成功下载。npm 11.6.2 会在重新生成时遗漏部分跨平台打包依赖。CLI 识别 Windows 安装目录、Unix 全局安装路径及符号链接。检测到该版本时使用 `npm exec` 运行固定的官方 npm 11.19.0，首次获取该版本也需要联网。项目本身仍用 `npm ci` 安装。

项目指南集中保存在 `skills/`。需要对应 IDE 的快捷入口时，在生成项目根目录运行以下命令，可一次选择多个目录。

```sh
node cli/tenonbox.mjs init-skills agents claude catpaw --dry-run
node cli/tenonbox.mjs init-skills agents claude catpaw
```

每个入口只包含技能元数据与指向原文的相对链接。重复运行会跳过已有的相同文件，发现本地定制则停止。框架升级不管理这些隐藏目录。

## 测试和持续集成

每个项目都包含核心单测、数据库契约测试、`tests/core.spec.ts` 和 `.github/workflows/verify.yml`。模块的专属测试与源码一起安装或移除。例如从 `studio` 排除 `support` 后，工单测试随之移除，计费、创作、文章、令牌和核心浏览器场景保留。

`src/routes/` 下的文件路由也随模块增减。双语页面用可选的 `{-$locale}` 路由段。比如 `content` 注册 `{-$locale}.blog.index.tsx`、`{-$locale}.blog.$slug.tsx` 和 `{-$locale}.cases.tsx`，`billing` 注册 `{-$locale}.pricing.tsx` 与 `{-$locale}.billing.tsx`。例如 `minimal` 加装 `billing` 后会补入定价路由并更新 `.tenonbox.json`。运行 `npm run check:arch` 可核对分发文件和指纹范围，再构建 Start 以重新生成路由树。自定义页面和测试也要遵守分层约束。

工作流在最低版本 Node.js 22.22.0 上执行依赖安装、架构检查、单测、构建和 Chromium 验收。默认 `sqlite` 无需数据库服务。`pg` 会启动 PostgreSQL 17 服务并为单测设置 `TEST_POSTGRES_URL`，`d1` 会执行 Wrangler 本地打包预演。所有工作流都在根目录安装依赖并运行测试。

工作流只在生成项目时按目标数据库写入，之后由项目维护者管理。生成项目用作发行源时，只能提供自身包含的模块。

## 修改功能

在生成目录执行，支持多个模块名、`--dry-run` 和 `--json`。路径 `../TenonBox` 指向保留了完整源码的发行目录。

| 命令 | 生效范围 |
| --- | --- |
| `disable content` | 关闭文章入口和操作，仅写产品配置，保留源码、依赖和表定义。自有模块在 `src/contracts/project.json` 声明的依赖须保持启用 |
| `enable content` | 启用已安装模块并打开依赖开关，缺少源码时提示恢复 |
| `remove content` | 删除独占文件及其源码基线，重建模块注册表，移除独占依赖 |
| `add content --source ../TenonBox` | 仅从同版本可信发行源复制新增模块文件，重建注册表、合并新增依赖并启用功能。从完整发行目录执行时可用 `--dir` 指向目标，省略 `--source` |

```sh
node cli/tenonbox.mjs disable content --dry-run
node cli/tenonbox.mjs disable content
node cli/tenonbox.mjs enable content
node cli/tenonbox.mjs remove content --dry-run --json
node cli/tenonbox.mjs remove content
node cli/tenonbox.mjs add content --source ../TenonBox
npm ci
npm run check:arch
npm run build
```

关闭或移除首页所属模块后，默认入口回退到 `/docs`。创作台占用根路径，新增或重新启用 `ai` 时，预设首页会切换到 `/`。修改开关后重新构建并重启服务。物理变更后先执行 `npm ci` 同步本机依赖。

`remove` 可直接在项目内执行，不需要发行目录。恢复时请保留与项目清单中 `version` 相同的本地发行副本。CLI 不记录发行目录的绝对路径，也不会从网络下载模块。使用不同版本的发行源会拒绝加装，须先单独执行升级。已有模块的自定义源码和其他依赖不会被同版本的 `add` 改写。

CLI 不操作数据库，`remove` 的 `retainedTables` 列出旧库中会保留的表名，不代表已探测这些表存在。新库只建立当前安装的表。恢复模块后连接原库即可再次读取旧记录。

生产切换前先结清交易、预占和待审批事项，按需撤销令牌并制作完整备份。移除模块后可用 `npm run db -- inspect` 核对历史表与行数。[加密快照](databases.md)默认包含这些表。

已有账户的项目新增或启用计费、推广模块后，服务会自动初始化商品目录并分批补齐邀请码。开放流量前可用 `npm run db -- reconcile [--batch-size 1..1000] [--drain] [--dry-run]` 手动处理。

- `--dry-run` 只查看是否需要初始化商品和待补码人数，可与其他参数组合。
- `--batch-size 100` 只处理一批，最多 100 人。加上 `--drain` 后每批最多 100 人，直至补齐。
- 省略 `--batch-size` 时每批最多 200 人，连续处理至完成。中断后重新执行可继续上次进度。详见[数据库维护](databases.md#模块变更)。

## 上线自查范围

`doctor --production --json` 只读取本地发行文件与当前进程的变量。它不自动加载 .env，不登录数据库，不查询托管平台上的 Secrets，也不会向第三方发送测试请求。输出的 `checks` 只有检查名称、是否满足和可选的说明，不会输出变量值。 生产环境须提供不少于 32 个字符的专用高熵 `BETTER_AUTH_SECRET`；诊断仅检查长度。

- 持久化检查识别 DATABASE_URL、TURSO_DATABASE_URL、持久化目录和已填写编号的 D1 绑定。Node 运行时可选择 PostgreSQL、Turso 或本机 SQLite 目录。检查通过不代表数据库可连接、目录可写、证书受信或表结构可用。
- 计费模块需要至少一组可用的服务变量。可选 Stripe、Creem、PayPal，也可单独选择支付宝或微信支付。人民币价格可在后台套餐或 `CNY_PRICES` 设置，诊断不核对具体报价。测试支付模式不通过上线检查。
- 模型模块需要至少一个已配置的模型服务。OpenAI、Gemini 可以只启用文本。Replicate 需指定至少一个媒体版本并配置结果存储。fal 和 Kie 也要求结果存储。检查不会验证模型权限、费用、商户审核、媒体地址或对象存储读写。
- 启用 [后台凭据管理](settings.md) 后会检查开关值与主密钥格式，无法验证口令是否匹配已有密文。仅保存在数据库中的凭据会标为未验证，相关检查返回失败及退出码 2。请再通过已部署服务的配置状态与受控联调完成核验。

## 升级

0.4.0 起，内置模块的独占实现和单测位于 `src/modules/<模块名>/`。项目清单格式 5 描述文件指纹和基线，数据库结构版本 2 描述表结构。两者均未随本次目录调整改变，不能据此判断源码布局兼容。请从 `.tenonbox.json` 的 `version` 确认模板版本。OpenAPI 和 MCP 使用 `src/contracts/version.mjs` 中的模板版本，项目自身可独立维护 `package.json` 的应用版本。

**旧布局请重新生成。** 保留旧目录和数据库备份，从新发行目录向空目录执行 `create`，按原预设和模块组合生成项目。使用独立空库完成首跑，逐项迁入品牌、配置和[自有业务](presets.md#自有业务模块)，如有业务数据另行导出、导入并核对。不要复制旧清单、旧基线或整棵源码树。

以下升级流程适用于采用新布局的项目。文件归属由 `src/contracts/ownership.ts` 定义。可用 `inspect --json` 查看各类路径、安装和启用的模块。

| 归属 | 范围 | 升级行为 |
| --- | --- | --- |
| `starter` | 产品配置、`src/ui/site.json`、品牌图、README、`wrangler.jsonc`、CI 工作流，以及 `src/contracts/project.json`、领域、平台和界面的 `project.ts`、`project.migrations.ts`、`project.sqlite.ts` 和 `project.pg.ts` 等自有业务入口 | 首次生成或文件缺失时写入。已有内容原样保留，显式增删或开关模块时更新产品功能配置 |
| `generated` | `package.json`、`package-lock.json`、`.tenonbox.json` | 按发行字段更新包配置，必要时交给 npm 解析锁，最后写入清单 |
| `managed` | 其余分发文件，包括框架源码、脚本和测试 | 比较上次发行、本地、新发行三份内容，符合条件的文本自动合并 |
| `user` | 项目自行添加的文件 | 保留在原处，不写入清单 |

**提交时同时纳入 `.tenonbox.json` 和 `.tenonbox-base/`。** 格式 5 的清单只保存发行版本、安装范围、文件摘要和包配置的字段指纹。CLI 以发行原文的 SHA-256 为文件名，在独立目录中保存 `.tenonbox-base/<摘要>.base`。相同内容共用一份基线，移除模块或升级时只清理不再使用的原文。工作副本仍与发行原文一致时，Git 可以复用同一内容对象。

受管脚本、部署模板、文档和源码均参与三方合并，例如 `vite.config.ts`、`tsconfig.json`、`Dockerfile` 和 `src/documents/*.md`。自动生成的模块注册表由生成器负责。项目自有文件、包配置和锁文件不复制到基线目录。基线单文件上限为 1 MiB，总量上限为 32 MiB，主清单上限为 1 MiB。含二进制的文件只做整文件比较。

升级前校验每个摘要和实际字节，拒绝符号链接、硬链接、目录联接、缺失或多余的基线文件。发现异常应从同一次可信提交恢复清单与基线。不要手改摘要，摘要只用于判断内容变化，发行源与提交本身需来自可信渠道。CLI 不读取格式 4 及更早版本。

`inspect` 跳过基线目录、依赖、构建输出、版本库、运行数据和框架自动生成的路由树及类型文件。`upgradeReady` 说明受管文件齐全且未发现受管源码改动。有本地改动时先查看 `modifiedManaged`、`missingManaged`，再用 `upgrade plan` 判断有无冲突。

准备可信的新发行目录，建议先提交项目改动并备份数据库。若 `src/product.json` 丢失，升级会按已安装模块重新生成默认配置并启用这些模块。原品牌和停用状态需从备份还原。以下命令从新发行目录执行。也可从项目目录运行本地 CLI 并明确提供 `--source <发行目录>`，若新版本增加文件，应优先使用新版本 CLI。

```sh
node cli/tenonbox.mjs inspect --dir ../my-site --json
node cli/tenonbox.mjs upgrade check --dir ../my-site
node cli/tenonbox.mjs upgrade plan --dir ../my-site --json
node cli/tenonbox.mjs upgrade apply --dir ../my-site --dry-run
node cli/tenonbox.mjs upgrade apply --dir ../my-site
node cli/tenonbox.mjs upgrade verify --dir ../my-site
```

- `upgrade check`、`upgrade plan` 和 `--dry-run` 只读。计划列出版本、数量汇总和下一步建议。有自动合并的文件时，`plan.merged` 单独列出这些路径。`plan.add`、`replace`、`remove`、`preserve`、`starter` 和 `conflicts` 分别列出新增、替换、移除、保留的本地改动、保留的初始文件和冲突。原有 `check`、`update` 仍可使用。
- `upgrade apply` 按已安装模块装配发行源，关闭开关不改变升级范围。仅处理明确列出的路径，禁止复制符号链接、硬链接及目录联接。请使用干净的可信发行源，自定义代码和文档中不得硬编码凭据。
- `upgrade verify` 在目标目录核对清单格式、基线内容、指纹范围、分发文件是否齐全和启用模块是否已安装。允许保留本地修改。成功退出码为 0，检查未通过或有冲突为 2，参数错误或执行失败为 1。
- 仅本地修改的文件会保留。双方修改不同区域时，CLI 在隔离目录执行 `git merge-file`，成功后把合并结果写回目标，基线推进到新发行原文。发生重叠修改或 Git 不可用时只报告冲突路径，不把冲突标记写进文件。修改过的模块专属文件在移除时也会触发冲突。
- `package.json` 的依赖、脚本、`engines` 和 `overrides` 按各组下的键独立合并。仅本地修改的字段保留。双方把同一字段改成不同值，或一方删除而另一方修改时，冲突项形如 `package.json#scripts.build`。项目名和其他自定义字段归项目所有。应用版本仍与原发行版本一致时才随升级更新，独立维护的应用版本保留。
- 任意冲突都会阻止整批升级。可在目标项目中先合并所需改动，再用 `--resolved` 逐项确认采用目标文件或字段。该选项只接受本次计划仍存在的受管文件合并冲突和包字段冲突，不适用于覆盖新增文件、强制物理删除或任意路径。例如已处理下列两个冲突时，可先预演再应用。

```sh
node cli/tenonbox.mjs upgrade plan --dir ../my-site --resolved src/ui/common.tsx --resolved "package.json#scripts.build"
node cli/tenonbox.mjs upgrade apply --dir ../my-site --resolved src/ui/common.tsx --resolved "package.json#scripts.build"
```

- 写入逐文件替换，最后更新指纹清单。磁盘异常中断时可能已更新部分文件，修复磁盘后重新检查并执行。升级完成后在目标目录执行 `npm ci`、`npm run check:arch`、`npm test` 和 `npm run build`。用 `npm run db -- status` 核对[数据库迁移](databases.md#版本化迁移)。CLI 不会自动下载发行包、安装依赖或修改数据库。

## 查一个已部署站点

先在目标站点创建只含 `site.health` 的短期 Agent 令牌，令牌持有人须是管理员或已获该项授权的运营员。以别名 `studio` 为例，在本机分别设置 `TENON_SITE_STUDIO_URL`（完整 HTTPS 源地址，本机可用 HTTP）和 `TENON_SITE_STUDIO_TOKEN`。不要将令牌放进命令行、仓库或公开日志。

```sh
node cli/tenonbox.mjs site status studio --json
```

输出包含选中的站点、环境、检查时间、当前通知待发/失败数，以及启用 AI 时的等待数、延迟检查数、保存待核实数和过去 24 小时失败数。`attention` 表示有待排查项，不代表站点宕机。延迟检查（超过 3 分钟）先检查进程或 Cron 和服务配置；存储待核实请查原任务和对象存储，不要重新提交生成。该命令不检测外部服务是否在线，不修改配置、不重试投递，也不接收任意操作名、地址或 Token 参数。每个别名使用独立令牌。
