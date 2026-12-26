# 开源发布核对清单

发布对象是可直接克隆的源代码仓库。本清单供维护者按版本核验，验证记录应写在对应的发布说明中。不要在公开日志中放入配置原文、订单样本或浏览器会话。

## 1. 核对发行内容

- [ ] 确认目标提交、版本号、[变更记录](../CHANGELOG.md) 和 [升级说明](../UPGRADING.md) 一致。确认是否要在仓库设置中启用 GitHub Template。
- [ ] 核对 [许可证](../LICENSE)、[署名](../NOTICE) 和素材来源。自有站点文案、截图、域名、图标不能混入公共模板。
- [ ] 检查本次提交范围、拟公开的 Git 历史与发布附件。排除真实密钥、环境文件、数据库、用户文件、日志和测试跟踪。若有凭据曾经泄漏，先轮换。
- [ ] 在 GitHub 设置中核实私密安全报告渠道可用，更新 [安全说明](../SECURITY.md)。核对默认分支、受保护分支和 CI 权限。

## 2. 从新目录验收

用目标提交从干净目录克隆。不要共享原目录的 `node_modules`、环境文件、构建产物或存储卷。记录操作系统、Node 和 npm 版本，区分本机缓存命中与无缓存下载。

```sh
npm ci
npm run doctor
npm run dev
```

- [ ] 访客可直接打开中英文首页，切换主题，处理并下载图片，不依赖外部服务。
- [ ] 注册首个沙盒用户，核对邮箱验证、登录、退出、恢复和管理员权限。第二个账户不能查看首个账户的记录。
- [ ] 完成 [README 体验流程](../README.md#验证与部署)，核对存储、扣费、下单、模拟支付和退款。
- [ ] 修改品牌与默认首页，确认导航、站点地图、页面标题和移动端布局。关掉计费时检查免费路径，移除示例时检查 [替换清单](product.md#换掉图片工具)。
- [ ] 关闭开发服务，再次启动后确认数据持久化。核对 `git status --short`，运行产生的私有文件和构建输出不应进入版本控制。

## 3. 回归和部署验证

准备 Chromium 和独立测试数据库，参照[验证手册](testing.md)配置测试环境。以下命令都在源码根目录执行。

```sh
npm run check:docs
npm run check:arch
npm run typecheck
npm test
npm run build
node tests/production-start.mjs
npm run worker:dry-run
npm run test:e2e
node tests/project-module.mjs
node tests/start-gate.mjs node .output/server/index.mjs
node tests/start-gate.mjs d1 .output-worker/server/wrangler.json
npm run verify:all
```

- [ ] 检查 [CI](../.github/workflows/verify.yml) 三个任务。确认容器迁移与启动、可选业务、临时 PG、Hyperdrive、本地 D1 和文件型 libSQL 的实际结果，标明失败与跳过条件。
- [ ] 逐版执行迁移与回滚演练。核验加密快照、文件存储、停卖、迟到回执、撤权和重启后的投递。
- [ ] 区分本机模拟、打包预演和真实服务联调。对外宣称支持某个正式渠道前，确认其官方配置、回调、账务和退款路径。不要用生产客户资料做演练。

## 4. 发布说明

列出目标提交、兼容性、影响范围、迁移、验证结果、已知限制和恢复条件。记录真实可用的反馈方式。创建公开仓库、推送、打标签、创建 Release 与部署站点均需单独确认目标和授权。
