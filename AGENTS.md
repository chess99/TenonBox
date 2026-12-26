# TenonBox 开发约定

先读[架构导览](ARCHITECTURE.md)。从项目根目录工作，使用 Node.js 22.22+（22 LTS）或 24.12+ 和根锁文件。直接在仓库里开发。先看 `src/product.json` 的品牌和 `features`。产品首页在 `src/site/Home.tsx`，新站报价和赠点在 `src/site/catalog.ts`，工具在 `src/site/Compressor.tsx`。关闭功能保留源码和历史表，改动入口时核对权限与数据边界。

## 按任务选指南

| 要完成的工作 | 从哪里开始 |
| --- | --- |
| 新增一个英文和简体中文均可直接访问的公开页面 | [公开页面](skills/tenon-public-page/SKILL.md)：路由、无脚本正文、索引与窄屏验收 |
| 修改文章草稿、发布图片或私密工单截图 | [编辑与私有文件](skills/tenon-editorial-media/SKILL.md)：模块条件、可见范围、单独恢复对象字节 |
| 准备发布、接入外部服务或改动数据库 | [发布核验](skills/tenon-release-check/SKILL.md)：Node / workerd、测试接收端、历史数据恢复及哪些结论仍待验证 |

## 改动落在哪里

- 修改可选业务先找 `src/modules/<模块名>/`。模块根目录接入各层注册表，`domain/` 放业务规则，`platform/` 放服务端实现，`providers/` 放服务商适配，`ui/` 放界面，`contracts/` 放专属契约。单测与实现放在同一层。核心能力和跨模块共享实现放在 `src/` 下的对应层。详见[模块边界](docs/product.md#模块边界)。
- 新增操作先明确输入、所有者、读写、审批与重复请求的结果。用匿名、普通用户、管理员和令牌做正反测试并更新接口约定。服务端检查授权、HTTP 请求和外部回执，审批执行时复核当前权限。正式模式禁止模拟服务。事务可能重试，内部不得发邮件、请求服务商或写文件。支付以验签且与订单匹配的服务端回执为准。
- `src/ui` 放公共页面和交互，`src/components/ui` 放无业务状态的基础组件，`src/routes` 接入 Start 路由。对外页面只写帮助用户完成任务的文案；维护说明用中文，放开发文档。
- 新增源码、测试和文档直接放入相应目录。业务操作、表、依赖和受开关控制的路由在 `src/contracts/modules.ts` 声明。改动 SQLite 表结构后执行 `npm run db:generate` 更新 PostgreSQL 定义。路由树由 Start 维护。

## 二次开发与发布

- [立项和首跑](skills/tenon-project-kickoff/SKILL.md)、[业务模块和 Drizzle](skills/tenon-business-module/SKILL.md)、[Cloudflare 部署](skills/tenon-cloudflare-deploy/SKILL.md)、[安全和审美审计](skills/tenon-quality-audit/SKILL.md)和[跨站运维](skills/tenon-remote-operations/SKILL.md)都有可执行检查。可从仓库的 `skills/` 直接阅读。真实敏感动作始终保留现场审批。
- 参考[替换图片工具的文件清单](docs/product.md#换掉图片工具)。站点自有导航在 `src/ui/project.ts`，业务问答在 `src/site/help.ts`。项目自有业务使用 `src/contracts/project.json` 和各层的 `project.ts`。把自有表登记在 `src/platform/db/project.sqlite.ts`，生成另一方言并验收加密恢复。D1 使用 batch，事务内禁止 HTTP 或文件 I/O。独立于模板的其他表须另外备份。参考[数据库指南](docs/databases.md)。
- 不从浏览器导入服务端驱动，不在生产请求内做 DDL，不把日常测试密钥当生产配置，不凭客户端回跳确认支付。所有写操作都需要明确角色、归属、幂等及失败处理。

## 提交前

本机 `npm ci` 后用 `npm run dev` 开发，不对外开放沙盒。改动先跑相关用例。编辑仓库文档后执行 `npm run check:docs`。合入前执行 `npm run check:arch`、`npm test`、`npm run build`，核对 Worker 构建与实际运行的范围见发布核验。界面要在桌面和手机宽度，用中英文和明暗主题走一遍主要动作。只在独立的、本机可丢弃数据上运行写入式验收；不用生产凭据、真实客户文件或外部通知地址。

默认用当前分支。提交前查看 `git diff --staged`，只提交本次已验证的改动。使用项目原创内容或许可明确的材料。数据库、密钥、构建输出和测试账户不进版本库。


### 主目录验收清单

合入本机主分支后，在 TenonBox 根目录用 Node 22 LTS 重新运行下列命令，不复用隔离工作树的安装状态或结果。只使用合成资料和隔离沙盒；浏览器需要先安装 Chromium，或明确选择本机受支持的 Chrome / Edge。

```sh
npm ci
npm run check:arch
npm run typecheck
npm test
npm run build
npm run build:worker
npm run test:e2e
```

预发布另行验证托管服务、付款商户和 OAuth 的真实配置。把跳过项与失败项列明，未验证不标成通过。
