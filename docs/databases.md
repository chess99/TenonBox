# 数据库切换、备份和恢复

## 选择存储

Node 服务与备份工具读取相同的进程环境变量。配置数据库之前先创建独立数据库或 SQLite 目录，沙盒首次连接自动初始化。正式服务只做只读校验，先用迁移账号执行下方命令。沙盒和生产必须使用不同的库。连接串及令牌属于凭据，请交给运行环境的密钥管理功能，不要写入产品配置、公开的 VITE_ 变量或版本库。

| 存储 | 配置 | 注意事项 |
| --- | --- | --- |
| SQLite | 不设 DATABASE_URL 与 TURSO_DATABASE_URL，设置 TENON_DATA_DIR | 默认沙盒目录为 `.data/sandbox`，生产目录为 `.data`，文件名为 `tenon.sqlite`，使用 WAL。容器需挂载持久卷 |
| PostgreSQL | DATABASE_URL 使用 postgres:// 或 postgresql:// | 应使用主库地址，按托管商要求设置 TLS 和可信证书 |
| Cloudflare D1 | Workers 环境的 DB 绑定 | 生产部署前运行下文的 D1 建表脚本，使用平台原生快照或 SQL 导出做恢复演练 |
| Turso / libSQL（Node） | 设置 TURSO_DATABASE_URL 和 TURSO_AUTH_TOKEN；DATABASE_URL 优先 | 采用官方客户端的 HTTPS 事务，令牌不放进 URL；独立文件型 libSQL 可用 file: 连接且不设置令牌 |
| Workers + PostgreSQL | 用 HYPERDRIVE 替换 DB 绑定，开启 nodejs_compat | 使用主库，**关闭 Hyperdrive 查询缓存**，由 Node 运维命令在主库完成迁移后再切换。绑定不可同时出现 |

Hyperdrive 配置见 [Cloudflare 官方 PostgreSQL 指南](https://developers.cloudflare.com/hyperdrive/examples/connect-to-postgres/)。在自己的 Wrangler 文件里把 `d1_databases` 换为 `"hyperdrive": [{ "binding": "HYPERDRIVE", "id": "<实际 ID>" }]`。正式运行时仅校验环境与迁移状态，不用请求账号执行 DDL。每次请求或定时事件按需创建一个轻量池，SSR 及同一请求内的查询复用；响应流结束或取消并完成关联后台任务后关闭池。不同请求不共享池，由 Hyperdrive 管理跨请求连接。每次请求首次使用连接池时会只读检查环境和迁移，沙盒与生产的 Hyperdrive 主库都需预先迁移。通过本地 Wrangler 的 `localConnectionString` 可连隔离的本机 PG 检查相同 Worker 代码。托管链路的 TLS、实际绑定和缓存策略仍须在自己的预发布环境确认。

Turso 事务应保持短小，不能把网络调用、文件处理放进业务事务。SDK 连不上、提交结果未知或超时就返回失败，不自动重放。远程服务的事务超时和写入配额也适用于初始化与整库恢复；遇到超限使用供应商原生快照，在隔离环境预演。详见 [Turso TypeScript SDK](https://docs.turso.tech/sdk/ts/reference)。

Node 根据运行时连接串选择驱动。Workers 使用 D1 绑定或通过 Hyperdrive 连接 PostgreSQL。Node 的本机验收使用独立的 SQLite 沙盒。验证 Workers 的 D1 读写要运行[数据库验收](testing.md#本机验收)，Wrangler 打包预演只检查发布包和绑定。

## 版本化迁移

在项目目录设置与应用相同的连接和 `TENON_SANDBOX`，先只读核对目标库。执行迁移前保留可恢复的备份。

```sh
npm run db -- status
npm run db -- migrate --dry-run
npm run db -- migrate
npm run db -- status
```

- `status` 展示配置环境、库内环境、结构版本、当前结构内表、历史表、自建表及行数。未初始化时库内环境和版本为 `null`。它和 `migrate --dry-run` 都不会初始化数据库，可检查缺表、缺列的旧库。
- `appliedMigrations` 列出已登记的编号、名称和毫秒时间戳。`pendingMigrations` 按模块列出待登记版本、缺失表（`missingTables`）、缺失列（`missingColumns`）和不符的索引（`invalidIndexes`）。新库按当前结构建表。项目表的待执行增量列在 `upgrades`。未声明的缺列、已登记版本与字段不一致、版本跳跃或降级都会阻止初始化。
- `migrate` 可创建缺失的表和具名索引，拒绝同名索引列顺序、唯一性或部分索引标记不符。发现漂移时先核对已有数据与自定义结构，在副本演练修正 SQL。`appliedNow` 列出本次处理的编号，`alreadyApplied` 列出此前已完成的编号。再次执行会保留原时间戳。迁移完成后确认 `pendingMigrations` 为空。

`schema_migrations` 按编号去重。SQLite 在立即事务中执行，PostgreSQL 在持有事务级咨询锁时执行。D1 冷启动用一次查询校验环境、结构版本、受管表、模块触发器和迁移记录。生产环境缺少结构时拒绝启动，沙盒仅在缺失时初始化。核心和各模块独立登记版本，如 `core.v2` 和 `billing.v2`。新库先解析所有受管字段，验证成功后才写入版本记录。功能开关不改变表结构，停用的业务仍保留表和历史记录。

内置模块在自己的 `migrations.ts` 中通过 `upgrades` 登记增量，和项目表共用逐版校验。已有 `billing.v1` 的站点请按[永久会员赠送升级说明](../UPGRADING.md#永久会员赠送)迁移。升级保留限时记录，新增永久赠送的到期日为 SQL `NULL`，每个工作区同一商品至多有一条永久赠送记录。

账户和认证共用 `users`，要求数据库结构版本为 2。新项目使用空库初始化，不能直接接入 v1 库。备份命令会拒绝只包含初始化元数据、迁移记录和限流记录的空库。恢复保留目标库自己的迁移记录。

### 项目自有表的增量迁移

项目表从版本 1 开始。新库直接按当前 Drizzle 定义建立最新结构，无需执行旧数据的回填。已上线的库按版本依次运行固定 SQL，后续改动 Drizzle 默认值不会改写过去的升级。

1. 在改动前执行 `npm run db -- status`。保存 `projectFields` 中本次涉及表的数据库列名，备份数据库，在隔离副本上演练。
2. 编辑 `src/platform/db/project.sqlite.ts`，将 `src/contracts/project.json` 中相应模块的 `version` 增加 1。在 [project.migrations.ts](../src/platform/db/project.migrations.ts) 追加一步。
3. 执行 `npm run db:generate` 和 `npm run check:arch`，把生成的 PG 定义与增量 SQL 一起提交。已发布步骤只追加，不原地修改。
4. 在目标库使用 `npm run db -- migrate --dry-run` 核对版本和本方言的待执行语句。停写、备份后执行 `npm run db -- migrate`，再查 `status` 和业务记录。生产 Worker 连接 D1 的流程见下一节。

[评价模块验收](../tests/project-module.mjs) 从版本 1 的 `message` 列升级到 `body`，为原记录补摘要，再增加置顶标记。

```ts
export const projectMigrations: readonly ProjectMigration[] = [
  {
    module: 'reviews', to: 2,
    before: { reviews: ['id', 'workspace_id', 'user_id', 'message', 'created_at'] },
    sql: [
      'ALTER TABLE reviews RENAME COLUMN message TO body',
      'ALTER TABLE reviews ADD COLUMN summary text',
      'UPDATE reviews SET summary = substr(body, 1, 20)',
    ],
  },
  {
    module: 'reviews', to: 3,
    before: { reviews: ['id', 'workspace_id', 'user_id', 'body', 'created_at', 'summary'] },
    sql: [{
      sqlite: 'ALTER TABLE reviews ADD COLUMN pinned integer NOT NULL DEFAULT 0',
      postgres: 'ALTER TABLE reviews ADD COLUMN pinned boolean NOT NULL DEFAULT false',
    }],
  },
]
```

- `before` 只列出字段发生变化的自有表，每张表列出变更前的全部数据库列名。新增表填空数组，纯数据更新可填空对象。SQL 由开发者编写和评审，作用范围应限制在本业务。
- 每项写一条不含分号的 SQL。SQLite、D1 和 Turso 使用 `sqlite` 语句。PostgreSQL 与 Hyperdrive 使用 `postgres`。共用语句直接写字符串。由迁移运行器管理事务、版本登记和回滚，不在 SQL 中写事务控制指令。
- 运行前校验来源版本和实际字段，执行后核对新结构。SQLite、PostgreSQL、Turso 的版本和数据在同一事务内提交。D1 逐版使用原子批次。重复执行不会重做已完成的步骤。涉及约束、类型、删表或大规模重算时，要先核对两种方言的真实行为与平台限制。列名校验无法证明数据语义正确。
- 多次发布期间的初始化数据应由当前应用提供。需要给现有站点补齐商品或邀请信息时，使用下文的显式回填命令。

### D1 部署

生产 D1 的项目增量由部署工具执行。本地 D1 沙盒可在启动时自动补齐。给已有 `reviews.v1` 的正式库升级时，先生成单步文件，例如 `npm run db -- d1-upgrade reviews 2 migrations/0001_reviews_v2.sql`。逐版生成，核对数据库、执行环境和顺序，使用 Wrangler 的 `d1 migrations apply` 作为事务执行和记账入口。已应用的文件由 Wrangler 跳过。直接重放同一份 SQL 将在第一条修改前因来源版本不匹配而拒绝。全新空库只需当前版本的完整建库脚本。

生产环境请先生成当前模块集合的 SQL 并检查目标绑定，首次部署或增加模块时执行。CLI 不访问远端，执行 Wrangler 命令才会写入指定数据库。脚本按当前结构建表，不能替代后续版本特有的数据迁移。

```sh
npm run db -- d1-schema ../private/d1-schema.sql
npx wrangler d1 execute DB --remote --file ../private/d1-schema.sql
```

保持生产环境 `TENON_SANDBOX` 未设置或为 `false`。本机演练使用另一个绑定和 `--local`，为沙盒生成脚本时设置 `TENON_SANDBOX=true`。重复执行同一结构不会删除现有记录。已被其他环境认领的库及旧版库会触发约束，不能通过修改元数据绕过检查。

### 维护内置结构

核心表在 `src/platform/db/core.sqlite.ts`，可选功能的表和增量迁移在 `src/modules/<模块>/schema.sqlite.ts` 与 `migrations.ts`。表定义统一使用 `columns.sqlite.ts` 提供的构建器。改动后运行 `npm run db:generate` 生成对应的 PG 类型与方言注册表，`npm run check:arch` 核对同步。PG 时间、布尔值和 Better Auth 日期字段由对应的方言构建器映射。

## 事务与数据边界

生产 Node 与 Worker 启动时只核对现有结构。更改 `ADMIN_EMAIL` 时按[发布流程](deployment.md#管理员变更)轮换，普通页面请求不会重设管理员。系统通过 `tenon_meta` 检查环境与结构版本。更新 D1 时先暂停写入，待所有实例切换到新版本后再开放。

每个账户注册时创建个人工作区和所有者成员关系。订单、订阅、积分、任务和审批等按工作区归属，用户编号用于审计。`db/select.ts` 根据操作选择记录，`db/repo.ts` 只写入新记录、删除的主键和有变化的列。账本变更通过触发器在同一事务中维护 `credit_balances` 的工作区余额，批次按有效期和发放时间使用。各模块的 `src/modules/<模块>/search.ts` 声明查询字段、身份信息可见范围、筛选条件、排序和历史记录投影。`db/search.ts` 统一处理分页和权限相关字段，未启用的模块不会执行查询。`GET /api/state` 限制工作区明细条数。余额、预占、邀请收益和管理概览由数据库对全部匹配记录聚合，明细截断不改变统计结果。

计费模块的 [loadWallet](../src/modules/billing/platform/db/wallet.ts) 按工作区和操作选取积分批次、预占和账本，[loadSettlement](../src/modules/billing/platform/db/settlement.ts) 加载当前订单和履约需要的记录。扩展收费操作可以参考 [平台层示例](../src/platform/project.ts)。不要根据首屏的 20 行流水计算余额。业务配置分别使用 `signupSettings`、`affiliatePolicy` 和 `showcaseSettings`，调整赠点不会覆盖投稿费。

`readOnly` 使用 SQLite 延迟事务、Turso 只读事务或 PostgreSQL 的可重复读只读快照。写入使用 SQLite 立即事务、Turso 写事务或 PostgreSQL 可串行化事务，支付前对订单加行锁。通知由 `UPDATE ... RETURNING` 按租约领取，确认时复核该条记录的租约，投递过程不阻塞工作区。D1 在首次读取归属记录时取得工作区版本，在同一原子批次内先校验版本，再写业务记录。每条写入均校验影响行数，失败时整批回滚。

| D1 作用域 | 典型操作 | 一致性检查 |
| --- | --- | --- |
| 单工作区 | 生成、结算、建单、账户和令牌管理、兑换 | 递增本工作区版本。按需复核套餐和配置。兑换限额用条件自增，每人每码只允许一条领取记录 |
| 多工作区 | 返佣、退款、代办工单、调账和审批 | 合并操作者、业务归属人和实际受影响的邀请人，按工作区编号排序，每个版本只递增一次 |
| 全局 | 注册、权限组、商品配置、文章、凭据和投递管理 | 校验并推进 `tenon_meta.updated_at`，同时保护受影响的工作区。全站聚合和维护还校验单行 workspace_revision |

新增写入路径时，必须在读取余额、权限、空集合等业务数据前捕获相应版本。D1 触发器在工作区插入、变更和删除时同步推进独立的聚合序号。单个工作区提交无需以该序号为前置条件。只读结果和业务错误在返回前也要通过读窗口校验。只有读窗口失效或批内断言确认回滚时才自动重试，D1 最多重试 64 次。提交结果不明时不得自动重放。不要从滞后的只读副本读取交易数据。

## 模块变更

用当前项目源码和目标库的连接配置运行以下命令，无需备份口令。预演只读，其余命令会按项目结构初始化数据库连接。

```sh
npm run db -- inspect
npm run db -- reconcile --dry-run
npm run db -- reconcile --batch-size 100
npm run db -- reconcile --batch-size 100 --drain
npm run db -- reconcile
```

`inspect` 返回数据库类型、环境、结构版本和行数。当前结构中的表列在 `installedTables`，仍有归属但未在当前结构中导出的历史表列在 `retainedTables` 并标注归属，其余表列在 `unmanagedTables`。请单独备份这些未纳入项目结构的自定义表。通过[项目自有入口](product.md#自有业务模块)登记并导出的表会进入 `installedTables`，参与统一加密备份和恢复。

`reconcile` 只处理已启用的模块。已有用户且商品目录从未初始化时写入三个默认商品，已有商品保持原样。初始化后清空目录，前台和后台都显示空目录。推广模块按注册时间和用户编号排序，仅给有个人工作区且缺少邀请码的用户分配新码，不追溯邀请关系。空库不写入模块数据。

- `--dry-run` 只预估本次是否需要写入默认商品（`billingSeeded`）及待补码人数（`remainingReferrals`）。与其他参数组合时仍只预演，不建表、不更新游标，`referralsBackfilled` 为 0。
- 单独指定 `--batch-size N` 时只处理一批，N 为 1 至 1000 的整数。加上 `--drain` 后按指定批量逐批提交，直至补齐。省略批量时默认每批最多 200 人，连续处理至完成。
- 每个满批的进度随邀请码一起提交到 `app_config` 的 `module:affiliate:cursor`。中断后重新执行可从上次位置继续，处理到末尾后清除游标。`referralsBackfilled` 是本次新增邀请码总数，`remainingReferrals` 是剩余人数。
- 普通 API、SSR 和定时清理都不会自动补商品和邀请码。Node 和 Hyperdrive 用上述维护命令处理。D1 可在部署时临时将 `TENON_RECONCILE` 设为 `true`，由 Cron 每轮补齐 100 个账户。确认商品和邀请码齐全后移除该开关。

在 `features` 中启用 `billing` 和 `affiliate` 后，重新构建并在切流前执行补齐。已有用户可用原账户下单或邀请新用户，系统不会补发注册赠送的积分。使用邀请码注册的新用户完成付款后，邀请人按当前规则获得佣金。重复执行 `reconcile` 不会重置商品或改写邀请码。

## 加密快照

在与线上版本一致的完整源码目录内执行，使用 Node.js 22.22+（22 LTS）或 24.12+。精简生产镜像不包含 TypeScript 命令源码，可从独立维护环境连接数据库。命令直接读取当前进程的变量，不自动加载 .env 文件。通过安全的密钥注入方式设置 TENON_BACKUP_PASSWORD，使用独立的高熵随机口令，至少 16 个字符。口令与快照分开保管，丢失后无法恢复。

```sh
npm run db -- backup ../private-backups/site-001.tenon
npm run db -- verify ../private-backups/site-001.tenon
```

- 目标父目录需预先创建，并限制为维护人员可访问。备份只创建新文件，拒绝覆盖已有路径。POSIX 系统使用 0600 权限，Windows 需检查父目录 ACL。勿将快照保存到站点静态目录、共享网盘或代码仓库。
- 默认范围 `--scope all` 在同一事务内读取当前结构和已知的历史表。显式指定 `--scope installed` 只备份当前结构，输出中用 `skippedRetainedTables` 列出排除的历史表。两种范围都不包含 `unmanagedTables`。
- TENONDB3 以带随机盐的 scrypt 派生密钥，按主键游标分页读取，用 AES-256-GCM 为每帧独立加密认证。文件头、帧顺序和结束帧均参与校验，截断、篡改或重排都会报错。文件包含账号、密码摘要、订单、审计、限流计数和加密凭据等隐私数据。对象存储和部署密钥需要另行备份。
- `verify` 可离线运行。它验证加密认证标签、环境和当前结构内表的列类型、主外键、工作区归属、任务预占及兑换计数。缺少表定义的历史表仅检查归属和行格式，恢复表定义后再做完整校验。输出包括范围及历史表行数。仅接受 TENONDB3 文件。
- 恢复时若历史表有数据且当前代码缺少对应表定义，命令会列出模块和表并停止。请先恢复对应版本的表定义，再对空库运行恢复，历史行将与当前结构一起校验和导入。仅在明确放弃这些历史数据时追加 `--skip-retained`，并核对 `skippedRetainedTables`。该参数不会跳过当前结构内表的校验。
- 恢复时锁定目标库的应用表，核对环境、结构和空库条件，按外键依赖顺序在单个事务内导入。目标库只允许存在初始化元数据。任意一行失败都会回滚本次导入。CLI 使用匿名临时 SQLite 和有限页缓存校验跨表约束，恢复按外键顺序分批写入。维护机需为临时库预留磁盘空间并保护系统临时目录，建议使用加密卷。命令失败后留下的文件可能不完整，只使用返回成功且校验通过的快照。

## 跨存储迁移

SQLite、PostgreSQL 与 Turso 使用相同的 TenonBox 逻辑备份格式，无需把连接串和令牌写入快照。D1 可用平台原生备份，或通过下面的离线导出流程转换为同一格式。

1. 确认源、目标使用兼容的应用版本和相同的沙盒模式。停止写入、定时任务和外部通知投递，安排支付回调暂停或后续重放。记录当前订单、用户、积分和待投递状态。
2. 使用源库连接配置完成备份和离线校验。准备目标空库及所需对象存储，保留源库和原始快照。
3. 将维护进程切换到目标库。生产保持 TENON_SANDBOX 未设置或 false，沙盒快照需显式设置为 true。执行恢复命令。

```sh
npm run db -- restore ../private-backups/site-001.tenon
```

4. 恢复后所有会话和邮件令牌失效。默认撤销 Agent 授权，需重新签发。只有确认快照足够新且不会恢复已撤销的授权时，才在恢复命令末尾追加 `--preserve-agents`。
5. 在隔离环境核对业务记录和对象链接，检查未投递通知、未完成订单及回调事件。确保旧进程不会再次投递或入账。切换服务连接后恢复流量并复核幂等结果。如需回退且目标库已有新写入，先对账并处理新增数据。

### D1 离线转换

停止写入后，使用 Wrangler 将可信数据库导出到私有目录，再由 SQLite 命令行工具装载到新建的临时库。以下命令使用 POSIX shell。SQL、临时库和恢复脚本均为明文，需限制访问并在演练后妥善清理。

```sh
npx wrangler d1 export DB --remote --output ../private/d1.sql
sqlite3 ../private/export.sqlite < ../private/d1.sql
npm run db -- d1-backup ../private/export.sqlite ../private/d1.tenon
npm run db -- verify ../private/d1.tenon
npm run db -- d1-restore ../private/d1.tenon ../private/restore.sql
npx wrangler d1 execute NEW_EMPTY_DB --remote --file ../private/restore.sql
```

`d1-backup` 只读打开导出库。`d1-restore` 只生成 SQL，目标必须是全新的独立数据库；导入前无需另行建表。脚本默认撤销机器凭据，不恢复会话、挑战码及临时授权。请先恢复所有含记录的历史表定义。编码后单条 INSERT 达到 100,000 字节会停止生成，此时改用平台原生快照。导入若中断，丢弃演练副本并从空库重新执行。只有核对完整数据、权限、私有对象与通知状态后才可切换绑定。

## 验证范围

### 关系表运行时

- Node 从 `runtime.node.ts` 调用 `openSQLite` 或 `openPostgres`，传入连接或连接池和环境。Turso 由 openTurso 初始化；调用方负责关闭连接。Workers 默认从 `runtime.ts` 调用 `connectD1`，传入 D1 绑定和环境，也可使用 Hyperdrive 绑定选择预迁移的 PostgreSQL。
- 各驱动均提供 `orm` 查询、`count`、`prune` 和 `atomic`。原子写入的每一项包含一条参数化写语句 `query` 和正整数 `expected`。影响行数不符时整批回滚。D1 在批内通过专用视图 `tenon_assert` 检查 `changes()`。影响行数不符时由触发器中止批次，每条写入额外需要一条不存储数据的断言。
- PostgreSQL、Turso 和 SQLite 支持 `transaction`。身份钩子借用外层事务时，冲突会返回 409 并回滚，不会在已中止的 PostgreSQL 事务中重放。Turso 的身份事务、业务写入和扩展表事务共用同一客户端的串行队列。回调内只通过传入的事务对象执行数据库操作，避免调用同一连接的外层接口。外部请求和文件操作放在事务之外。

`node --import tsx --test src/platform/db/schema.test.ts` 按 `src/contracts/modules.ts` 和项目业务声明核对两套表定义。具体表数以该版本的架构检查输出为准。测试覆盖结构漂移拒绝、版本检测、跨工作区争用、账本事务投影及兑换唯一性。本地 D1 用收件箱记录检查跨工作区版本冲突和全站聚合重试。提供 `TEST_POSTGRES_URL` 后还会在专用测试库中创建随机命名的 schema，测试完成后删除该 schema。测试账户需有建 schema 权限。启用推广模块时，`src/modules/affiliate/platform/affiliate.test.ts` 使用同一测试连接串和独立 schema 核验渠道归因、提现分摊、退款冲回、导出权限和跨库快照。

### 备份与驱动协议

`node --import tsx --test src/platform/databases.test.ts` 覆盖协议参数、并发写入竞争、限流计数、事务回滚、文件篡改、错误口令、离线校验和空库恢复。备份命令同时验证 `--scope all` 和 `--scope installed`。本地使用 SQLite 与文件型 libSQL 的真实数据库引擎验证；不等同于访问托管 Turso。上线前应在目标服务商的专用测试库验证权限、TLS、并发、配额和灾难恢复过程。

## 在服务器端使用自定义业务表

自建表可放在项目自己的目录，使用标准 Drizzle `sqliteTable` / `pgTable` 定义并由业务自己的迁移创建。具体驱动的 `orm` 可做类型化 CRUD、联表和分页；不要把自建表塞进 TenonBox 内置的受管表清单或从客户端导入连接。若需要关系查询，可用 store.withSchema({ projectNotes, projectNoteRelations }) 为当前连接注册项目表和关系，随后通过 orm.query.projectNotes 调用 findMany 等标准接口。与内置 schema 导出重名会失败。例：

```ts
import { eq } from 'drizzle-orm'
import { sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { sqliteStore } from '../platform/local.ts'

const notes = sqliteTable('project_notes', { id: text('id').primaryKey(), title: text('title').notNull() })
const store = await sqliteStore('.data/dev', 'sandbox')
try {
  await store.transaction(async tx => {
    await tx.insert(notes).values({ id: 'hello', title: '初稿' })
    await tx.update(notes).set({ title: '定稿' }).where(eq(notes.id, 'hello'))
  })
  const rows = await store.orm.select().from(notes)
} finally { await store.close() }
```

在应用路由中复用服务端运行时提供的 store，按 store.kind 区分方言后使用 store.orm，上例独立脚本执行并显式关闭。PG 使用 `openPostgres(...).orm` 和对应的 PG 表；D1 的事务入口是 `orm.batch([...])`，不能把交互式事务直接搬过去。Turso 使用 `tursoStore(...).orm`。自建表在 `db inspect` 中标记为 unmanaged；默认 TenonBox 逻辑备份不包含它们，自行备份或使用全库快照。

## 审计归档

自动维护不会按条数删除审计记录。需要导出历史时，在受限的私有目录运行 `npm run db -- audit-archive <新文件.jsonl> --before 2026-12-01`；截止日为 UTC 零点，不含当天。命令以一致的只读快照分页导出操作、执行状态、对象、主体、时间与耗时，不导出请求正文或凭据，不覆盖已有文件，也不从库里删除数据。旧记录的未知字段保持为空。仅在打印成功与行数后使用文件；失败留下的文件可能不完整。归档包含内部标识，请用受访问控制的存储保管。D1 使用经授权的私有本地副本进行同等导出。
