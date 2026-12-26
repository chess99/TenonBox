# TenonBox 架构与维护边界

TenonBox 是面向个人账户的模块化单体。克隆仓库即可启动。每个项目持有一套应用源码、一份锁文件和自己的 Git 历史。账户、授权和交易共用一个关系数据库。每个账户有一个个人工作区，订单、积分和任务按工作区隔离。当前没有面向多人团队的共享账单或组织切换界面。

## 从用户动作找代码

| 要改的行为 | 入口 | 需要守住的边界 |
| --- | --- | --- |
| 品牌、首页和定价 | [产品配置](src/product.json)、[站点目录](src/site)、[自有导航](src/ui/project.ts) | 配置随前端公开。已有站点的后台配置可以覆盖品牌和商品默认值 |
| 双语 URL、搜索摘要和首屏 | [文件路由](src/routes)、[页面加载](src/ssr.ts)、[页面数据](src/platform/page.ts) | 英文使用根路径，中文加 `/zh`。私有页面按当前身份检查，禁止共享缓存 |
| 账户、管理员与登录 | [身份适配](src/platform/identity)、[开户](src/platform/auth.ts)、[权限组](src/platform/roles.ts) | 会话核验、主体归属、操作权限分开处理。生产管理员还要验证邮箱 |
| 自有业务 | [项目声明](src/contracts/project.json)、[领域入口](src/domain/project.ts)、[存储入口](src/platform/project.ts) | 普通页面无需创建后台。涉及权益的写入在一个事务中核价、扣费并保存 |
| 内置业务 | [模块目录](src/modules)、[依赖和归属](src/contracts/modules.ts) | 模块定义自己的记录、操作、查询、页面和结算规则。跨模块依赖显式声明 |
| 订单、会员与账本 | [计费模块](src/modules/billing)、[订单可见字段](src/modules/billing/domain/view.ts) | 只信任已核验的渠道回执。退款按来源批次回退，重复通知不重复发放 |
| 授权扩展 | [Cloudflare 服务管理](src/integrations/cloudflare) | 所有者按需连接 Email 和 R2。管理入口、授权回调和资源选择按需加载，部署绑定独立使用 |
| 对外访问 | [HTTP 入口](src/platform/api.ts)、[操作执行](src/platform/actions.ts)、[OpenAPI](src/platform/protocol.ts) | 浏览器、令牌、MCP 复用授权和业务规则。系统回执不进入公开操作目录 |
| 数据与部署 | [数据库代码](src/platform/db)、[部署指南](docs/deployment.md)、[迁移说明](docs/databases.md) | 生产只读校验结构。迁移、历史数据补齐、管理员轮换独立执行 |

## 一次写入如何完成

以登录后保存图片预设为例，访客压缩、比较、下载全部在浏览器内完成。只有用户主动保存参数时才走下面的链路。

```mermaid
flowchart TD
  UI["导出设置"] -->|"参数、预期费用、幂等键"| API["同源检查与会话核验"]
  API --> Auth["操作权限与个人工作区"]
  Auth --> Seen{"同一主体是否已提交此键"}
  Seen -->|"相同输入"| Receipt["读取已提交结果"]
  Seen -->|"不同输入"| Conflict["拒绝复用幂等键"]
  Seen -->|"新请求"| Prepare["加载个人预设与所需权益"]
  Prepare --> Execute["重新核价并执行领域操作"]
  Execute --> Commit["原子提交预设、账本、审计与回执"]
  Commit --> Display["刷新账户余额和预设列表"]
  Receipt --> Display
```

服务端只选取当前操作需要的记录。业务代码不能把没有加载的集合视为全库空集。使用 `unit.append` 追加流水，用 `unit.save` 合并局部变更。只有加载了完整的所属集合才使用 `replace`。普通列表和单表读取可直接使用 Drizzle 和当前请求的只读上下文，先按账户或工作区过滤。涉及余额、订单、幂等回执等关联写入时使用同一事务。事务可能重试，网络、邮件和文件写入应在事务外执行。通知任务随业务提交，由定时器或 Worker Cron 接续。

[预设回归](src/platform/project.test.ts) 验证同键重放、并发余额、跨账户隔离和恢复。[评价模块验收](tests/project-module.mjs) 演示另一种业务如何接入权限、筛选、双语路由和数据库迁移。

## 功能开关的边界

`src/product.json` 的 `features` 只配置内置业务。站点自有业务来自 `src/contracts/project.json`。默认内置功能为 `billing`，站点示例为 `image-profiles`。组合示例见[产品配置](docs/product.md#功能开关)。

| 业务 | 依赖 | 是否默认开放 |
| --- | --- | --- |
| 登录、个人资料、权限组、站内通知、管理员基础页面 | 核心 | 是 |
| `billing` 计费、订阅、赠送、试用和积分 | 核心 | 是 |
| `content` 文章、`support` 工单、`agents` 令牌与 MCP | 可分别启用 | 否 |
| `ai` 创作与对话、`redeem` 兑换活动、`showcase` 付费投稿、`affiliate` 推广 | 分别依赖 `billing` | 否 |

- 功能开关控制可用操作、入口、导航、公开索引和会话字段。源码、依赖和已登记的表都保留。关闭功能后不要直接删除仍需履约的表或处理器。
- 后台的页面可见性只管理对应的访客入口。API 授权仍由服务端独立判断。
- `TENON_SALES_PAUSED=true` 只暂停接收新订单。旧订单、退款、自动续费回执和待审批请求的处理见[临时停卖](docs/commerce.md#暂停接收新订单)。
- 要永久换掉站点示例，按[替换清单](docs/product.md#换掉图片工具)调整源码。

## 选择运行环境

本机沙盒默认 Node + SQLite。常驻收费服务优先考虑 Node + PostgreSQL，边缘站点优先考虑 Workers + D1。单机持久化 SQLite、Turso 和 Workers + Hyperdrive 是可选连接路径。一个部署使用一种主库，运行中不会自动搬迁或切换数据。

SQLite 和 PostgreSQL 两套 Drizzle 类型通过 `npm run db:generate` 同步。工具只改写指定的方言导入，手写 SQL 和触发器需要独立验证。已有业务库使用随版本提交的 SQL。D1 通过批次和版本条件维护并发一致性，网络中断后结果不明时，先查回执再决定是否重试。

## 维护范围

- 业务增长优先按目录拆开。只有出现稳定的跨项目复用需求时，再决定是否独立发布包或拆服务。
- 接收上游修复使用 [Git 和迁移说明](UPGRADING.md)。
- 本机测试覆盖合成商户、文件桶与回调。真实支付账户、托管服务配额、域名和邮件投递须在实际环境单独核验。详见[验证手册](docs/testing.md)与[安全说明](SECURITY.md)。
