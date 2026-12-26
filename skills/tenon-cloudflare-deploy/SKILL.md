---
name: tenon-cloudflare-deploy
description: 准备 TenonBox Workers 部署或 D1/Hyperdrive/R2 联调；用于本地发布预演及变更确认。
---

# tenon-cloudflare-deploy

先读 `docs/deployment.md` 与 `docs/databases.md`。同一 Worker 部署只能二选一绑定 **D1 (`DB`)** 或 **Hyperdrive (`HYPERDRIVE`)**，禁止同时绑定。

## 绑定与存储隔离

| 绑定名 | 用途 | 要求 |
| --- | --- | --- |
| `DB` | Cloudflare D1 数据库 | 与 `HYPERDRIVE` 互斥；生产与沙盒严禁共用库 |
| `HYPERDRIVE` | 指向 PostgreSQL 主库 | 与 `DB` 互斥；提前完成数据库迁移，关闭会破坏写后读的查询缓存 |
| `JOURNAL_FILES` | 公开博客图片 R2 桶 | 独立桶，不与工单或头像混用 |
| `TICKET_FILES` | 私密工单附件与头像 R2 桶 | 独立私有桶，禁止开启公开访问或自定义公网域名 |

`wrangler.jsonc` 中已提供 `r2_buckets` 示例注释；实际生产 ID、Secret 和域名仅通过运行平台管理，不提交进仓库。

## 构建、预演与本地 workerd 验证

```sh
# 本地检查绑定、构建和打包，不上传
npm ci
npm run worker:dry-run

# 使用本地 D1 验证真实入口
node tests/start-gate.mjs d1 .output-worker/server/wrangler.json
node tests/start-gate.mjs d1 .output-worker/server/wrangler.json --identity
node tests/worker-payments.mjs
```

使用 Hyperdrive 时提供独立的本机 `TEST_HYPERDRIVE_URL`，执行 `node --import tsx tests/worker-hyperdrive.mjs`。在能安全注入生产变量的私密环境中，运行 `npm run doctor -- --target worker --production`。它不会读取远端密钥。

也可执行 `npm run worker:dev` 启动本地沙盒 Worker，实际验证：
1. 关 JS 访问 `/` 与 `/zh/` 均返回各自语言的完整 SSR HTML。
2. 真实写入与重启后读回（验证 D1 或 Hyperdrive 持久化）。
3. 后台 Cron（`* * * * *`）与 `waitUntil` 可推进异步任务与 Outbox 投递。

## 生产发布前确认

仅在明确获得部署授权后执行 `npm run worker:deploy`，发布前核对：
- `TENON_SANDBOX` 未设置或为 `false`，`APP_URL` / `BETTER_AUTH_URL` 为正式 HTTPS 域名且不冲突。
- 绑定 ID、`TENON_SETTINGS_KEY`、邮件/支付/模型凭据、定时触发器与 R2 桶策略已核对。
- 已完成一次目标库加密备份并确认可回滚版本；发布后仅用只读健康检查（`site.health` / `/api/state`）验收，禁止用真实退款或对外发通知做生产探针。
