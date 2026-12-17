# 项目生成和升级

使用 Node.js 24.12 或更新版本，CLI 使用 Node 标准库和项目内置的服务配置检测逻辑。从可信的 TenonBox 发行目录执行生成命令。目标需为空或尚未创建。

```sh
node cli/tenonbox.mjs create ../my-site --preset studio
cd ../my-site
npm ci
node cli/tenonbox.mjs doctor
npm run dev
```

默认生成全功能的 `studio` 和 Vite 入口。可选 [五种预设](presets.md)。`--framework next` 或 `--framework start` 额外分发 [Next.js](next.md) 或 [TanStack Start](start.md) 入口及独立锁文件。`--database sqlite|pg|d1` 校验并记录目标数据库，默认 `sqlite`。该选项不创建远端资源，也不切换驱动。Node 按 `DATABASE_URL` 选择 PostgreSQL 或本机 SQLite，Workers 使用 D1 绑定。

```sh
node cli/tenonbox.mjs create ../journal --preset content --without billing,showcase
node cli/tenonbox.mjs create ../creator --preset minimal --with ai,support --database d1
```

`--with` 先补齐依赖，`--without` 再移除指定模块。两个列表不能包含同一模块。移除 `billing` 时须同时排除仍依赖它的功能。品牌和公开开关保存在 `src/product.json`，随浏览器资源发布，请勿填入凭据。

## 测试和持续集成

每个项目都包含核心单测、数据库契约测试、`tests/core.spec.ts` 和 `.github/workflows/verify.yml`。模块的专属测试与源码一起安装或移除。例如从 `studio` 排除 `support` 后，工单测试随之移除，计费、创作、文章、令牌和核心浏览器场景保留。

选择 `--framework start` 后，`adapters/start/src/routes/` 下的文件路由也随模块增减。`content` 管理 `blog.index.tsx`、`blog.$slug.tsx` 和 `cases.tsx`，`billing` 管理 `pricing.tsx`，`showcase` 管理 `showcase.tsx`。例如 `minimal` 加装 `billing` 后会补入定价路由并更新 `.tenonbox.json`。运行 `npm run check:arch` 可核对分发文件和指纹范围，再构建 Start 以重新生成路由树。自定义页面和测试也要遵守分层约束。

工作流在 Node.js 24 上执行依赖安装、架构检查、单测、构建和 Chromium 验收。默认 `sqlite` 无需数据库服务。`pg` 会启动 PostgreSQL 17 服务并为单测设置 `TEST_POSTGRES_URL`，`d1` 会执行 Wrangler 本地打包预演。Vite 项目仅运行根目录的验证步骤。`next` 和 `start` 项目只追加所选适配器的安装、构建、沙盒测试和浏览器测试。

`check`、`update`、`add` 和 `remove` 使用清单里的框架和数据库生成工作流并比较指纹。生成项目用作发行源时，只能提供自身包含的模块和框架文件。跨框架生成请使用完整发行目录。

## 修改功能

在生成目录执行，支持多个模块名、`--dry-run` 和 `--json`。路径 `../TenonBox` 指向保留了完整源码的发行目录。

| 命令 | 生效范围 |
| --- | --- |
| `disable content` | 关闭文章入口和操作，仅写产品配置，保留源码、依赖和表定义 |
| `enable content` | 启用已安装模块并打开依赖开关，缺少源码时提示恢复 |
| `remove content` | 删除独占文件，从共享入口、两套表定义、依赖和锁文件中移除文章模块 |
| `add content --source ../TenonBox` | 从发行源恢复缺失文件、装配和依赖，并启用功能。从完整发行目录执行时可用 `--dir` 指向目标，省略 `--source` |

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

CLI 不操作数据库，`remove` 的 `retainedTables` 列出旧库中会保留的表名，不代表已探测这些表存在。新库只建立当前安装的表。恢复模块后连接原库即可再次读取旧记录。

生产切换前先结清交易、预占和待审批事项，按需撤销令牌并制作完整备份。移除模块后可用 `npm run db -- inspect` 核对历史表与行数。[加密快照](databases.md)默认包含这些表。旧版指纹没有 `modules`，按全量安装处理，先使用新发行版 `update`，再执行物理移除。

已有账户的项目新增或启用计费、推广模块后，服务会自动初始化商品目录并分批补齐邀请码。开放流量前可用 `npm run db -- reconcile [--batch-size 1..1000] [--drain] [--dry-run]` 手动处理。

- `--dry-run` 只查看是否需要初始化商品和待补码人数，可与其他参数组合。
- `--batch-size 100` 只处理一批，最多 100 人。加上 `--drain` 后每批最多 100 人，直至补齐。
- 省略 `--batch-size` 时每批最多 200 人，连续处理至完成。中断后重新执行可继续上次进度。详见[数据库维护](databases.md#模块变更)。

## 上线自查范围

`doctor --production --json` 只读取本地发行文件与当前进程的变量。它不自动加载 .env，不登录数据库，不查询托管平台上的 Secrets，也不会向第三方发送测试请求。输出的 `checks` 只有检查名称、是否满足和可选的说明，不会输出变量值。

- 持久化检查识别 DATABASE_URL、TURSO_DATABASE_URL、持久化目录和已填写编号的 D1 绑定。当前 Node 运行时仅接受 PostgreSQL 连接串或本机 SQLite 目录。检查通过不代表数据库可连接、目录可写、证书受信或表结构可用。
- 计费模块需要至少一组可用的服务变量。可选 Stripe、Creem、PayPal，也可单独选择支付宝或微信支付。人民币通道还需 CNY_PRICES 中至少一项有效的预设价格。测试支付模式不通过上线检查。
- 模型模块需要至少一个已配置的模型服务。OpenAI、Gemini 可以只启用文本。Replicate 需指定至少一个媒体版本并配置结果存储。fal 和 Kie 也要求结果存储。检查不会验证模型权限、费用、商户审核、媒体地址或对象存储读写。
- 启用 [后台凭据管理](settings.md) 后会检查开关值与主密钥格式，无法验证口令是否匹配已有密文。仅保存在数据库中的凭据会标为未验证，相关检查返回失败及退出码 2。请再通过已部署服务的配置状态与受控联调完成核验。

## 升级

准备可信的新发行目录，建议先提交项目改动并备份数据库。使用新版本 CLI，以下命令从新发行目录执行。也可从项目目录运行本地 CLI 并明确提供 `--source <发行目录>`，若新版本增加文件，应优先使用新版本 CLI。

```sh
node cli/tenonbox.mjs check --dir ../my-site --json
node cli/tenonbox.mjs update --dir ../my-site --dry-run
node cli/tenonbox.mjs update --dir ../my-site
```

- `check` 和 `--dry-run` 只读。机器输出中 `plan.add`、`replace`、`remove`、`preserve` 和 `conflicts` 分别列出新增、替换、移除、保留和冲突文件。成功退出码为 0，检查未通过或有冲突为 2，参数错误或执行失败为 1。
- 生成时保存 `.tenonbox.json`，记录发行版本、框架、数据库偏好、安装模块和分发文件 SHA-256。升级按已安装模块装配发行源，关闭开关不改变升级范围。请将该文件纳入版本控制，勿手工改动。清单路径由 CLI 代码固定，禁止复制符号链接、硬链接及目录联接。仅处理明确列出的文件，跳过数据库、运行目录、.env、.dev.vars、版本库和依赖目录。请使用官方净版发行源，自定义代码和文档中不得硬编码凭据。
- 升级以文件摘要进行比较。用户独自修改的文件保持不变。双方同时修改、待移除文件有本地改动或恢复路径已有不同内容时，整批计划暂停。先备份本地变更，再手工合并冲突，必要时让目标文件暂时与新发行版一致，执行更新后恢复已合并的修改。升级到分模块测试布局时，CLI 会移除旧指纹清单中未定制的合并测试和发行专用脚本。请在预演中核对 `plan.remove`。项目配置、清单外文件及其余已停止分发的旧文件会保留。
- 写入逐文件替换，最后更新指纹清单。磁盘异常中断时可能已更新部分文件，修复磁盘后重新检查并执行。升级完成后执行 `npm ci`、`npm test`、`npm run build`，按版本说明完成数据迁移和部署。CLI 不会自动下载发行包、安装依赖或修改数据库。
