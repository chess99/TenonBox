import { int, operation, str } from "./operation.ts"
import type { Order } from "./model.ts"

const page = { query: str(254), offset: int(Number.MAX_SAFE_INTEGER, 0), limit: int(100) }
const filters = { ...page, userId: str() }
const read = { read: true }

type Filter = { query?: string; userId?: string; offset?: number; limit?: number; status?: string }

function matches(query: string | undefined, ...fields: (string | undefined)[]) {
  return !query || fields.some(field => field?.toLowerCase().includes(query.toLowerCase()))
}

function slice<T>(rows: T[], { offset = 0, limit = 25 }: Filter, time: (row: T) => number) {
  // 每个调用方传入筛选后的新数组，读取操作不会改变存储中的顺序。
  rows.sort((a, b) => time(b) - time(a))
  return { items: rows.slice(offset, offset + limit), total: rows.length }
}

function maskedEmail(email: string) {
  const [local, domain] = email.split("@")
  return domain ? (local.length > 1 ? local.charAt(0) : "") + "***@" + domain : "***"
}

// 检索只在允许投影的字段中进行，避免通过结果总数推断其他字段。
function orders(name: "billing.orders" | "billing.payments" | "billing.refunds", description: string,
                date: "createdAt" | "paidAt" | "refundedAt", states: Order["status"][]) {
  return operation("admin", name, description, {}, { ...filters, status: str(10, states) }, (s, _ctx, a) => {
    const found = s.orders.filter(o => states.includes(o.status) && (!a.userId || o.userId === a.userId) &&
      (!a.status || o.status === a.status) &&
      matches(a.query, o.id, o.userId, o.planId, o.status, o.currency ?? "USD", o.checkout?.provider))
    const selected = slice(found, a, o => o[date] ?? o.createdAt)
    const items = selected.items.map(o => ({
      id: o.id, userId: o.userId, planId: o.planId, amount: o.amount, currency: o.currency ?? "USD",
      status: o.status, createdAt: o.createdAt, paidAt: o.paidAt, refundedAt: o.refundedAt,
      paymentProvider: o.checkout?.provider,
    }))
    return { items, total: selected.total }
  }, read)
}

export const queries = [
  operation("admin", "ticket.list", "查询客服工单及消息正文", {},
    { ...filters, status: str(10, ["open", "closed"]) }, (s, _ctx, a) => {
      const found = s.tickets.filter(t => (!a.userId || a.userId === t.userId) && (!a.status || a.status === t.status) &&
        matches(a.query, t.id, t.userId, t.subject))
      const selected = slice(found, a, t => t.createdAt)
      return { total: selected.total, items: selected.items.map(({ id, subject, status, userId, createdAt, messages }) =>
        ({ id, subject, status, userId, createdAt, messages: messages.map(({ body, userId, createdAt }) =>
          ({ body, userId, createdAt })) })) }
    }, read),
  operation("admin", "admin.users", "按编号、昵称或完整邮箱查询用户，邮箱脱敏", {},
    { ...filters, status: str(10, ["verified", "unverified"]) }, (_s, ctx, a) => {
      const found = ctx.users.filter(u => (!a.userId || u.id === a.userId) &&
        (!a.status || u.verified === (a.status === "verified")) &&
        (matches(a.query, u.id, u.name) || u.email.toLowerCase() === a.query?.toLowerCase()))
      const selected = slice(found, a, u => u.createdAt)
      const items = selected.items.map(({ id, name, email, role, createdAt, verified }) =>
        ({ id, name, maskedEmail: maskedEmail(email), role, verified, createdAt }))
      return { items, total: selected.total }
    }, read),
  operation("admin", "admin.timeline", "按用户编号查询单个用户的业务时间线", { userId: str() }, page, (s, _ctx, a) => {
    const found = s.timeline.filter(item => item.userId === a.userId && matches(a.query, item.id, item.body))
    const selected = slice(found, a, item => item.createdAt)
    return { total: selected.total, items: selected.items.map(({ id, userId, body, createdAt }) =>
      ({ id, userId, body, createdAt })) }
  }, read),
  operation("admin", "ai.tasks", "查询任务状态与积分消耗，不返回生成内容", {},
    { ...filters, status: str(10, ["pending", "succeeded", "failed"]) }, (s, _ctx, a) => {
      const found = s.tasks.filter(t => (!a.userId || t.userId === a.userId) && (!a.status || a.status === t.status) &&
        matches(a.query, t.id, t.userId, t.kind, t.status, t.provider))
      const selected = slice(found, a, t => t.createdAt)
      const items = selected.items.map(({ id, userId, kind, status, cost, createdAt, finishedAt, provider }) =>
        ({ id, userId, kind, status, cost, createdAt, finishedAt, provider }))
      return { items, total: selected.total }
    }, read),
  orders("billing.orders", "查询订单状态和金额", "createdAt", ["pending", "paid", "refunded"]),
  orders("billing.payments", "查询支付记录，包括后续退回的付款", "paidAt", ["paid", "refunded"]),
  orders("billing.refunds", "查询全额退款记录", "refundedAt", ["refunded"]),
]
