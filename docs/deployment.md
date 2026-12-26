# 部署指南

## 先确定数据放在哪里

本机首跑直接用 `npm run dev`。要上线时，常驻 Node 进程推荐连接 PostgreSQL，Worker 推荐绑定 D1。单机 SQLite、Turso 和 Hyperdrive 的使用条件见[数据库指南](databases.md)。预发布与生产分开配置域名、凭据和数据库。

## Node 与容器

1. 安装 Node.js 22.22+（22 LTS）或 24.12+，执行 `npm ci`、`npm test` 和 `npm run build`。Nitro 产物位于 `.output/`，保留完整目录。
2. 用运行环境的密钥服务设置 APP_URL、BETTER_AUTH_SECRET（至少 32 个高熵字符）、ADMIN_EMAIL、邮件或 OAuth 凭据（受限后台亦可配置配对的 OAuth 凭据，见[认证与恢复](identity.md)），关闭 TENON_SANDBOX，使用全新的 TENON_DATA_DIR 或 DATABASE_URL。生产入口直接读取进程环境。
3. 执行 `npm run doctor -- --production` 检查配置。用相同目标库运行 `npm run db -- migrate --dry-run`，确认后执行 `npm run db -- migrate` 和 `npm run db -- status`，确保没有待处理迁移。使用应用账号启动 `npm start`，使用 `NITRO_HOST=127.0.0.1`、`NITRO_PORT=3000` 可明确限制为本机访问。反向代理必须固定公开域名，转发正确的 Host 和 Origin，并在入口做按客户端来源的限流。
4. 通过 HTTPS 注册并验证站点所有者，检查管理员入口和普通用户边界。先在第三方测试模式完成结账、退款和通知复核，再启用正式凭据。

### 从本机文件检查配置

项目根目录的 [.env.example](../.env.example) 列出 Node 生产配置，可复制为 Git 忽略的 `.env.production.local`。把示例域名和管理员邮箱替换为自己的值，并填写数据库、邮件与支付配置。可用密码管理器生成身份密钥。凭据不加 `VITE_` 前缀，避免被前端打包。

如果平台未直接注入变量，使用 Node 的 `--env-file` 显式载入。进程中已有的同名变量优先，操作前请确认实际目标。以下命令在项目根目录执行。

```sh
node --env-file=.env.production.local scripts/doctor.mjs --target node --production
node --env-file=.env.production.local src/platform/backup.ts migrate --dry-run
node --env-file=.env.production.local src/platform/backup.ts migrate
node --env-file=.env.production.local src/platform/backup.ts status
node --env-file=.env.production.local .output/server/index.mjs
```

### Docker

同一提交构建迁移镜像和运行镜像。运行镜像只含服务产物，生产进程不会自动建表。下面以单机 SQLite 为例，在私有环境文件中将 `TENON_DATA_DIR` 设为 `/data` 并留空连接串。命名卷同时保存数据库和本机文件，首次使用空卷时 Docker 从镜像复制目录权限。使用已有卷时保证容器内 `node` 用户有读写权限。

```sh
docker build --target migrate -t tenon-migrate .
docker build -t tenon-app .
docker volume create tenon-data
docker run --rm --env-file .env.production.local -v tenon-data:/data tenon-migrate migrate --dry-run
docker run --rm --env-file .env.production.local -v tenon-data:/data tenon-migrate migrate
docker run --rm --env-file .env.production.local -v tenon-data:/data tenon-migrate status
docker run --rm --env-file .env.production.local -v tenon-data:/data -p 127.0.0.1:3000:3000 tenon-app
```

多个实例使用 PostgreSQL 和共享对象存储。数据库的建表权限只交给迁移账号，应用使用权限更小的账号。Docker 的环境文件使用简单的 `KEY=value` 行，避免依赖 shell 展开或引号转义。

## 管理员变更

首次注册会登记生产环境设置的 `ADMIN_EMAIL`，对应用户验证邮箱后才有管理权。变更前停止原实例，核对新邮箱和目标数据库。Node 设好新变量后执行 `npm run db -- sync-owner`，再启动新版本。Worker 在更新绑定后由下一次 Cron 按新邮箱同步。同步完成前，配置不匹配的登录和带身份请求返回 503。同步会撤销旧所有者的会话、站内验证链接、令牌、待审授权和角色组成员关系。新所有者仍须验证邮箱。用新旧账户分别检查权限。不要混跑两套管理员配置。

## 代理和页面缓存

在反向代理终结 TLS 时，设置 `APP_URL` 为浏览器实际访问的 HTTPS 源。若同时配置 `BETTER_AUTH_URL`，两者必须同源。SSR 和浏览器接口均按配置的来源选择 Cookie 名称、链接和安全字段，忽略来自客户端的转发主机头。

Workers 默认禁止共享 HTML 缓存。Cloudflare 和其他 CDN 不能仅依赖 `Vary: Cookie` 进行隔离。只有确认边缘缓存规则会对带 Cookie、Authorization、Referer、查询串的请求绕过缓存，尊重 `private, no-store` 及 `Set-Cookie`，且不会缓存 `/api/*`、`/_serverFn/*`、登录及后台页面时，才可在 Worker 上显式设置 `TENON_SHARED_HTML=true`。Node 如位于无法正确区分请求的共享代理后，设置 `TENON_SHARED_HTML=false`。上线前交替使用匿名和已登录会话访问同一地址，核对响应头、用户信息和重定向。

## Workers

默认 `npm run worker:dev` 使用本地 D1。要改用 Hyperdrive，先在独立 PG 上完成迁移，再按[数据库指南](databases.md)替换绑定。构建和验证命令见 [验证手册](testing.md)。部署前为独立环境创建 D1，将 wrangler.jsonc 中的全零数据库编号替换为绑定目标的真实编号，并检查 Worker 名称、定时任务和路由归属。根配置管理 DB 和 Cron；构建产物的配置会补上运行时入口和 ASSETS 绑定。

生产 D1 先按[数据库维护](databases.md)生成并核对建库 SQL，再用 Wrangler 对目标绑定执行。首次生产访问只核验版本、表与必要触发器。沙盒可自行建立空库。

需要持久化博客图片、工单附件时，在根 `wrangler.jsonc` 的顶层配置以下绑定，并把示例名称换成当前环境的两个独立 R2 桶。工单桶不得开放 r2.dev 或绑定公开域名，下载必须经过应用鉴权；博客图片也可经应用提供，无需给桶开放公共权限。
```json
"r2_buckets": [
  { "binding": "JOURNAL_FILES", "bucket_name": "tenon-journal" },
  { "binding": "TICKET_FILES", "bucket_name": "tenon-tickets-private" }
]
```

生产密钥使用相应环境的 Workers Secrets，公开变量可在根配置的 `vars` 中声明。不要把沙盒配置带入生产。

```sh
npm run worker:dry-run
npm run doctor -- --target worker --production
```

第一条命令检查顶层绑定、构建 Worker 并调用本地 Wrangler 打包，产物在 `.data/worker`。第二条命令在有相应环境变量的机器上检查生产必需配置，无法确认远端 Secrets、D1 数据结构和配额。发布命令 `npm run worker:deploy` 会修改远程站点。不要在本机验证或 CI 验收中执行发布命令。

请实测账号注册与登录的 CPU 时间、D1 事务、媒体传输内存和模型调用的最长耗时。开发模拟器无法验证线上资源配额，第三方 API 也可能限制边缘节点出口。

## 升级与恢复

发布前记录代码版本、环境变量版本和数据库快照。SQLite 在线备份应使用其备份接口，或停写并关闭进程后连同日志文件一起保存。PostgreSQL 与 D1 采用一致性备份，同时保存对象桶、支付配置和订阅事件版本。必须先在隔离实例恢复并核对用户数量、积分余额和历史订单，再执行生产升级。

从旧快照恢复可能丢失近期回执和幂等记录。恢复期间暂停对外收款和通知，按支付服务商的账目对账并查漏补缺，然后重新放行。禁止仅凭浏览器支付回跳补发权益。
