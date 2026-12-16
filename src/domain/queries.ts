import { int, operation, str } from "./operation.ts"

const page = { query: str(254), offset: int(Number.MAX_SAFE_INTEGER, 0), limit: int(100) }
const filters = { ...page, userId: str() }
const read = { read: true }
export type Filter = { query?: string; userId?: string; offset?: number; limit?: number; status?: string }

// 在统一的操作入口完成授权和参数规范化，检索由仓储执行。
function query(name: string, description: string, states: string[]) {
  return operation("admin", name, description, {}, { ...filters, status: str(10, states) },
    (_s, _ctx, args) => args, read)
}
export const queries = [
  query("ticket.list", "查询客服工单及消息正文", ["open", "closed"]),
  query("admin.users", "按编号、昵称或完整邮箱查询用户，邮箱脱敏", ["verified", "unverified"]),
  operation("admin", "admin.timeline", "按用户编号查询单个用户的业务时间线", { userId: str() }, page,
    (_s, _ctx, args) => args, read),
  query("ai.tasks", "查询任务状态与积分消耗，不返回生成内容", ["pending", "succeeded", "failed"]),
  query("billing.orders", "查询订单状态和金额", ["pending", "paid", "refunded"]),
  query("billing.payments", "查询支付记录，包括后续退回的付款", ["paid", "refunded"]),
  query("billing.refunds", "查询全额退款记录", ["refunded"]),
]
