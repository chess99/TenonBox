# 验证手册

验证目标是判断同一用户动作在不同入口和运行环境下是否产生同样的业务结果。所有测试都使用合成数据。不要在测试进程里配置商户凭据、生产数据库或真实通知地址。

## 发布前检查

在项目根目录，使用 Node.js 24.12 或更高版本和 npm。以下步骤需要从仓库根目录执行。

```sh
npm ci
npm run build
npm test
node tests/matrix.mjs sqlite d1
npx playwright install chromium
npm run test:e2e
node tests/presets.mjs
npx wrangler deploy --dry-run --outdir .data/worker
```

已有桌面 Chrome 时可省略安装 Chromium，PowerShell 里设置 `$env:PLAYWRIGHT_CHANNEL = "chrome"`。浏览器测试独占本机 4186 端口，不复用旧实例。失败截图和跟踪文件位于 `.data/e2e`，可能包含本机沙盒链接，勿公开。

数据库验收会启动独立服务进程。D1 使用 Wrangler 的本地模拟器并隔离持久化目录。PostgreSQL 可设置环境变量 `TEST_POSTGRES_URL` 后执行 `node tests/matrix.mjs pg`，只允许连接专用的空白测试库。运行器检测到已有应用状态表会退出，运行后保留测试数据以便复核。每次重测应换用新数据库。

## 验收范围

| 入口 | 核心断言 |
| --- | --- |
| `npm test` | 记账、到期和退款，权限与生命周期，外部协议模拟，脚手架与持久化 |
| `tests/acceptance.mjs` | HTTP 注册、用户隔离、并发支付、佣金撤回、任务预占和退回、订阅取消、博客、工单、付费审核、兑换竞争 |
| `tests/acceptance.mjs` 的 MCP 用例 | 令牌只看到授权工具，预览没有副作用，人工批准后发放积分，撤销令牌立即生效 |
| `tests/workbench.spec.ts` | 浏览器保留访客输入，完成注册与创作，下载并打开作品，移动端布局，购买与工单，语言与主题记忆，对话历史与删除，中文文章搜索与服务端元数据 |
| `tests/presets.mjs` | 从清单实际生成五个项目，各自编译和启动，访问首页，对照可见操作与禁用模块 |
| Wrangler dry run | 只生成 Worker 发布包并检查绑定，不向线上部署 |

根目录验收数据以默认 studio 产品为基准。定制功能后同步调整产品级验收场景。预设测试复用上级目录的依赖和编译器，独立分发时还应把生成目录放在其他位置执行一次 `npm ci` 和 `npm run build`。

## 真实服务验收

协议测试使用受控返回值，可重复检查签名、金额、重放、乱序、网络失败等分支。接入商户测试账号后，再核对每一笔交易在商户端、订单、积分流水、佣金和通知之间的对应关系。回调与浏览器回跳的到达顺序都要覆盖。

模型服务需核对任务提交、供应商状态、结果保存、访问权限、超时恢复和实际成本。对外提供服务前单独完成 HTTPS、密钥轮换、域名、邮件送达、备份恢复、隐私与负载验收。

MySQL 8 使用专门的本机空库，设置 TEST_MYSQL_URL 后执行 `node tests/matrix.mjs mysql`。若回环连接使用 caching_sha2_password 且没有启用 TLS，请预先通过可信渠道读取该实例 RSA 公钥到 MYSQL_SERVER_PUBLIC_KEY。参见 [存储与迁移](databases.md)。
