# 数据库切换、备份和恢复

## 选择存储

Node 服务与备份工具读取相同的进程环境变量。配置数据库之前先创建独立数据库或 SQLite 目录，首次连接会自动初始化应用表。沙盒和生产必须使用不同的库。连接串及令牌属于凭据，请交给运行环境的密钥管理功能，不要写入产品配置、公开的 VITE_ 变量或版本库。

| 存储 | 配置 | 注意事项 |
| --- | --- | --- |
| SQLite | 不设 DATABASE_URL 与 TURSO_DATABASE_URL，设置 TENON_DATA_DIR | 默认目录为 .data，文件名 tenon.sqlite，使用 WAL。容器需挂载持久卷 |
| PostgreSQL | DATABASE_URL 使用 postgres:// 或 postgresql:// | 应使用主库地址，按托管商要求设置 TLS 和可信证书 |
| MySQL 8 | DATABASE_URL 使用 mysql://用户:密码@主机:3306/数据库 | 需要可选依赖 mysql2。非本机必须启用 TLS，使用系统信任链或将 PEM 证书内容放入 MYSQL_CA |
| Turso / libSQL | DATABASE_URL 使用 libsql://数据库域名 或 https://数据库域名，另设 TURSO_AUTH_TOKEN | 内置 HTTP v3 pipeline 客户端。只接受根地址，不附加查询或令牌。仅回环地址可使用 HTTP |
| Cloudflare D1 | Workers 环境的 DB 绑定 | 独立于 Node 连接串，使用 D1 控制台和供应商原生备份恢复工具 |

若未定义 DATABASE_URL，程序也会读取 TURSO_DATABASE_URL。显式定义为空字符串时使用 SQLite。MySQL 用户名、密码和库名含有特殊字符时应按 URL 规则编码，驱动不接受附加参数。MySQL 使用 InnoDB 与 utf8mb4，连接本机时若提供 MYSQL_CA 也会启用证书验证。标准安装 `npm ci` 包含可选驱动，曾省略可选依赖时可执行 `npm ci --include=optional`。Workers 入口只引用 D1，Node 数据库驱动不会进入 Worker 包。

本机回环连接若未启用 TLS，MySQL 8 的 caching_sha2_password 或 sha256_password 完整认证可能需要 RSA 公钥。通过可信的管理渠道取得并核验数据库服务器的 RSA 公钥，将 PEM 全文注入 MYSQL_SERVER_PUBLIC_KEY，支持多行文本或以字面量 `\n` 表示换行。请勿提供私钥或文件路径。驱动禁用自动获取公钥。固定公钥只保护密码交换，远程连接仍要求 TLS 和服务器身份验证。

所有写入都基于同一个应用状态版本。更新只有在版本仍匹配时才会成功，竞争失败的事务从最新状态重新计算。限流计数独立存放，MySQL 在同一事务和行锁下递增并读取计数，libSQL 使用 UPSERT RETURNING。不要将读请求路由到可能滞后的只读副本。整份快照的大小受运行时内存、网络请求限制、数据库容量及 MySQL 的 max_allowed_packet 等参数约束。增长较快的业务应在达到上限前改用分表设计。

## 加密快照

在与线上版本一致的完整源码目录内执行，使用 Node.js 24.12 或更新版本。精简生产镜像不包含 TypeScript 命令源码，可从独立维护环境连接数据库。命令直接读取当前进程的变量，不自动加载 .env 文件。通过安全的密钥注入方式设置 TENON_BACKUP_PASSWORD，使用独立的高熵随机口令，至少 16 个字符。口令与快照分开保管，丢失后无法恢复。

```sh
npm run db -- backup ../private-backups/site-001.tenon
npm run db -- verify ../private-backups/site-001.tenon
```

- 目标父目录需预先创建，并限制为维护人员可访问。备份只创建新文件，拒绝覆盖已有路径。POSIX 系统使用 0600 权限，Windows 需检查父目录 ACL。勿将快照保存到站点静态目录、共享网盘或代码仓库。
- 备份从一次一致性读取获得整份应用状态，使用带随机盐的 scrypt 派生密钥和 AES-256-GCM 加密认证。文件包含账号、密码摘要、订单、业务记录、审计、幂等记录和通知队列等隐私数据。不含环境变量、独立限流计数、外部对象存储内容及服务商账户配置。对象存储和密钥需要另行备份。
- verify 可离线运行，不连接数据库。它验证加密认证标签、格式版本和基本结构，输出环境、源版本号及创建时间，不展示业务数据。它无法判断备份是否足够新、业务账目是否完整或外部对象是否可用，建议定期在隔离库演练恢复。
- 恢复要求目标应用状态为空且版本为 0。恢复过程采用条件写入并读回核对。若并发写入先发生，恢复不会覆盖对方数据。若回读提示状态变化，应立即确认其他进程已停止，检查目标库。命令不清空现有数据库。

## 跨存储迁移

在 SQLite、PostgreSQL、MySQL、Turso / libSQL 之间迁移可使用同一格式的快照。D1 分块格式由 Workers 维护，本命令不直接连接 D1。

1. 确认源、目标使用兼容的应用版本和相同的沙盒模式。停止写入、定时任务和外部通知投递，安排支付回调暂停或后续重放。记录当前订单、用户、积分和待投递状态。
2. 使用源库连接配置完成备份和离线校验。准备目标空库及所需对象存储，保留源库和原始快照。
3. 将维护进程切换到目标库。生产保持 TENON_SANDBOX 未设置或 false，沙盒快照需显式设置为 true。执行恢复命令。

```sh
npm run db -- restore ../private-backups/site-001.tenon
```

4. 恢复后所有会话和邮件令牌失效。默认撤销 Agent 授权，需重新签发。只有确认快照足够新且不会恢复已撤销的授权时，才在恢复命令末尾追加 `--preserve-agents`。目标数据库采用本地版本序列，源库版本号仅用于溯源。
5. 在隔离环境核对业务记录和对象链接，检查未投递通知、未完成订单及回调事件。确保旧进程不会再次投递或入账。切换服务连接后恢复流量并复核幂等结果。如需回退且目标库已有新写入，先对账并处理新增数据。

## 验证范围

### 关系表运行时

`src/platform/db` 提供独立的关系表接口。0.1.0 服务和备份命令继续使用原存储。关系表初始化只面向独立空库或同版本关系库，尚未提供旧数据迁移。首次初始化将环境和结构版本写入 `tenon_meta`，后续连接不匹配时返回 503。

- Node 从 `runtime.node.ts` 调用 `openSQLite` 或 `openPostgres`，传入连接或连接池和环境。调用方负责关闭连接。Workers 从 `runtime.ts` 调用 `openD1`，传入 D1 绑定和环境。
- 三端均提供 `orm` 查询、`count`、`prune` 和 `atomic`。原子写入的每一项包含一条参数化写语句 `query` 和正整数 `expected`。影响行数不符时整批回滚。D1 在批内逐条检查 `changes()`，每条写入额外需要一条检查语句。
- PostgreSQL 和 SQLite 支持 `transaction`。回调内只通过传入的事务对象执行数据库操作，避免调用同一连接的外层接口。外部请求和文件操作放在事务之外。

`node --import tsx --test src/platform/db/schema.test.ts` 检查两套表定义、SQLite 和本地 D1。提供 `TEST_POSTGRES_URL` 后还会在专用测试库中创建随机命名的 schema，测试完成后删除该 schema。测试账户需有建 schema 权限。

### 现有存储

`node --import tsx --test src/platform/databases.test.ts` 覆盖协议参数、并发版本竞争、限流计数、事务回滚、文件篡改、错误口令、离线校验和空库恢复。协议测试使用受控的 MySQL 驱动与 libSQL HTTP 响应，SQLite 使用真实数据库文件。上线前应在目标服务商的专用测试库验证权限、TLS、并发、配额和灾难恢复过程。
