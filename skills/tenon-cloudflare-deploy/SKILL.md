---
name: tenon-cloudflare-deploy
description: 准备 TenonBox Workers 部署或 D1/Hyperdrive/R2 联调；用于本地发布预演及变更确认。
---

# tenon-cloudflare-deploy

1. 读 docs/deployment.md 与 docs/databases.md。先确认目标是 D1 还是 Hyperdrive，二者不能同时绑定；媒体桶按公开和私密用途分开。
2. 在根目录用 Node 22 运行 `npm ci` 与 `npm run build:worker`，再用 `npx wrangler deploy --dry-run --config .output-worker/server/wrangler.json --outdir .data/worker` 检查 Worker 包；不把预演当成部署。
3. 本地 workerd 启动后测试双语响应、实际数据库写入及重启后持久化。Hyperdrive 指向隔离主库，切换前确认迁移和查询缓存策略。凭据只通过运行平台管理。
4. 若得到部署授权，再检查绑定 ID、域名、备份恢复、回滚版本和只读健康检查；不要用真实退款或发送通知做生产探针。
