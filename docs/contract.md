# 应用接口

开发时默认地址为 http://127.0.0.1:5173。业务接口使用 JSON，时间戳为 Unix 毫秒，ID 为字符串。金额使用对应币种的最小单位，USD 和 CNY 均以分存储。支付会话、外部回调与模拟结账的规则见 [支付与模型](providers.md) 和 [人民币收款](domestic.md)。

## 选择入口

| 入口 | 调用者 | 结果 |
| --- | --- | --- |
| `GET /api/state` | 浏览器 | 当前用户、站点公开配置、有限的个人历史及管理员概要，明细见[分页查询](commerce.md) |
| `GET /api/operations` | 会话或 Bearer 令牌 | 当前身份在已启用模块中可用的操作及 JSON Schema |
| `GET /api/openapi.json` | 开发者 | 业务操作 OpenAPI 描述 |
| `POST /api/actions/{name}` | 会话或 Bearer 令牌 | 按操作定义读取数据或提交写请求 |
| `POST /api/mcp` | Bearer 令牌 | 无状态 MCP 工具发现、预览、调用 |

浏览器用同源 HttpOnly Cookie，POST 请求需携带同源 Origin 和 JSON 请求体。成功后读取响应结果并按需刷新状态。常规 HTTP 失败使用非 2xx 和 error 字段，MCP 调用还需检查 JSON-RPC error 与 result.isError。敏感操作返回待审批单时，业务数据尚未变更。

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
