# 应用接口

开发时默认地址为 http://127.0.0.1:5173。业务接口使用 JSON，时间戳为 Unix 毫秒，ID 为字符串。金额使用对应币种的最小单位，USD 和 CNY 均以分存储。支付会话、外部回调与模拟结账的规则见 [支付与模型](providers.md) 和 [人民币收款](domestic.md)。

## 选择入口

| 入口 | 调用者 | 结果 |
| --- | --- | --- |
| `GET /api/state` | 浏览器 | 当前用户、站点公开配置、个人历史首屏及管理员概要 |
| `GET /api/posts` | 访客或登录用户 | 搜索已发布文章，返回摘要页和分类 |
| `GET /api/posts/:slug` | 访客或登录用户 | 返回单篇正文及同分类文章摘要 |
| `GET /api/operations` | 会话或 Bearer 令牌 | 当前身份在已启用模块中可用的操作及 JSON Schema |
| `GET /api/openapi.json` | 开发者 | 业务操作 OpenAPI 描述 |
| `POST /api/actions/{name}` | 会话或 Bearer 令牌 | 按操作定义读取数据或提交写请求 |
| `POST /api/mcp` | Bearer 令牌 | 无状态 MCP 工具发现、预览、调用 |

浏览器用同源 HttpOnly Cookie，POST 请求需携带同源 Origin 和 JSON 请求体。成功后读取响应结果并按需刷新状态。常规 HTTP 失败使用非 2xx 和 error 字段，MCP 调用还需检查 JSON-RPC error 与 result.isError。敏感操作返回待审批单时，业务数据尚未变更。

## 文章检索

内容模块启用时，`GET /api/posts?query=版画&category=设计&limit=10&offset=0` 返回 `{items,total,categories}`。`query` 最长 254 字符，匹配标题、正文、分类或路径中的字面子串。`category` 最长 40 字符，精确匹配。两者留空表示不限。`limit` 默认 25，范围 1–100，`offset` 默认 0，须为非负整数。结果按更新时间和编号倒序，`total` 为筛选后的总数，`categories` 为全部已发布文章的非空分类去重列表。

摘要字段为 `id、slug、title、category、createdAt、updatedAt、excerpt`，未分类时省略 `category`。`GET /api/posts/:slug` 按编码后的路径查找，直接返回单篇文章对象，含 `body` 和最多三条 `related` 摘要，未命中返回 404。两种响应均排除作者账户编号。登录会话和已授权令牌可调用 `post.list` 查询同样的摘要页，或用 `post.get {slug}` 获取单篇正文，后者不附关联列表。

## 订单和个人历史

`billing.checkout` 和 `billing.renew` 执行成功后返回 `{orderId,order}`。复用待付单时保留原订单报价。后续支付与退款操作只传 `{orderId}`。`billing.order {orderId}` 直接返回本人订单的最新公开字段，订单不存在或归属其他账户均返回 404。订单投影排除支付会话、交易凭证、内部发票编号和返佣明细。扫码期间每 4 秒查询单笔订单，最终状态仍以服务端入账为准。

`GET /api/state` 的 `data` 和 `workspace.read` 均省略 `posts`。个人历史各返回最新 20 条，`hasMore` 按下表的字段名标记是否还有下一页。对应操作接收 `{limit?,offset?}`，默认 20 条，从 0 开始，最多 100 条，按创建时间和编号倒序返回 `{items,total}`。

| 字段 | 只读操作 | 返回内容 |
| --- | --- | --- |
| orders | `my.orders` | 本人订单，与 `billing.order` 使用相同投影 |
| ledger | `my.ledger` | 积分流水，含已到期但尚未落账的扣减 |
| tasks | `my.tasks` | 作品任务和可用结果，排除对话轮次 |
| tickets | `my.tickets` | 本页工单及按时间正序排列的完整消息。首屏每单仅附最新 3 条，有更早消息时标记 `hasEarlier: true` |
| notifications | `my.notifications` | 站内通知和已读状态 |
| timeline | `my.timeline` | 个人操作记录 |
| withdrawals | `my.withdrawals` | 本人提现申请及状态 |
| submissions | `my.submissions` | 本人投稿及关联订单编号 |

上述只读操作无需审批或幂等键。个人历史与订单详情仅限当前账户的个人工作区，管理员也遵循相同限制。接口不接受自选用户或工作区编号。令牌需逐项授权，关闭模块后对应操作不可用。

## 读取工作区

在个人中心创建仅含 workspace.read 的访问令牌，将令牌放入当前进程的 TENON_KEY 环境变量。以下示例不会写入业务数据。

```js
const origin = 'http://127.0.0.1:5173'
const response = await fetch(new URL('/api/actions/workspace.read', origin), {
  method: 'POST',
  headers: {
    Authorization: 'Bearer ' + process.env.TENON_KEY,
    'Content-Type': 'application/json'
  },
  body: '{}'
})
const result = await response.json()
if (!response.ok) throw new Error(result.error)
console.log(result.balance)
```

每次独立写操作都应生成新的 Idempotency-Key，网络重试时沿用原键与请求内容。相同调用身份下，24 小时内复用同一键且参数变更会返回 409。需要预览影响时，使用 X-Preview 头并设为 true。预览不保留事务，产生的编号不能用作后续请求凭证。

## 增加业务操作

1. 在 [领域层](../src/domain/index.ts) 注册唯一名称、调用角色、输入约束、读写类型及审批要求。用服务端上下文确定用户、时间和沙盒状态，按记录所有权限定访问。
2. 业务处理器修改本次事务的状态副本。存储层可能遇到竞争并重新执行处理器，外部副作用应通过已提交的任务或通知队列触发。
3. 明确所属模块及其关闭时的访问行为。按需补充公开视图、管理视图和前端状态类型，避免将私有字段序列化到浏览器或工具响应。
4. 检查身份隔离、审批、幂等与并发路径，在 [CLI 清单](../cli/files.mjs) 登记新增源码，并运行 [验收流程](testing.md)。

更多说明见 [身份和运营](platform.md)、[业务流程](domain.md)。
