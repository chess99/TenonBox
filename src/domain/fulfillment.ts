import { check, day, log, mine, owned, requireItem, type DomainState, type Order } from "./model.ts"
import { policy } from "./catalog.ts"
import { grant, reclaim } from "./credits.ts"

// 只允许同步修改事务草稿。返回 undefined 让类型检查拒绝异步处理器。
export type Fulfillment = {
  id: string
  paid(s: DomainState, order: Order, now: number): undefined
  refunded(s: DomainState, order: Order, now: number): undefined
}

// UTC 自然月，月末订阅在较短月份落到当月最后一天，下一周期恢复锚点日期。
function periodEnd(start: number, months: number, anchor: number) {
  const dt = new Date(start)
  dt.setUTCMonth(dt.getUTCMonth() + months + 1, 0)
  dt.setUTCDate(Math.min(dt.getUTCDate(), new Date(anchor).getUTCDate()))
  return dt.getTime()
}

const subscription: Fulfillment = {
  id: "subscription",
  paid(s, order, now) {
    if (order.interval === "once" || order.invoiceId) return
    const { userId, planId } = order
    let sub = s.subscriptions.find(x => x.userId === userId)
    if (sub && sub.expiresAt > now) {
      check(sub.id === order.subscriptionId && order.periodStart === sub.expiresAt, "订阅周期已变化", 409)
    } else {
      sub = { ...owned(userId, now), planId, expiresAt: now }
      s.subscriptions.unshift(sub)
    }
    order.subscriptionId = sub.id
    order.periodStart = sub.expiresAt
    order.periodEnd = periodEnd(order.periodStart, order.interval === "month" ? 1 : 12, sub.createdAt)
    sub.expiresAt = order.periodEnd
    delete sub.canceledAt
  },
  refunded(s, order) {
    if (!order.subscriptionId) return
    const sub = requireItem(s.subscriptions.find(x => x.id === order.subscriptionId))
    const periods = s.orders.filter(o => o.subscriptionId === sub.id && o.status === "paid")
    sub.expiresAt = periods.reduce((end, o) => Math.max(end, o.periodEnd!), sub.createdAt)
    for (const pending of s.orders) {
      if (pending.subscriptionId === sub.id && pending.status === "pending") pending.periodStart = sub.expiresAt
    }
  },
}

const credits: Fulfillment = {
  id: "credits",
  paid(s, order, now) {
    if (!order.credits) return
    grant(s, order.userId, now, order.credits, "订单到账", order.periodEnd, order.id)
    log(s, order.userId, now, `订单已支付，到账 ${order.credits} 点`, "支付成功")
  },
  refunded(s, order, now) {
    if (!order.credits) return
    reclaim(s, order.id, now)
    log(s, order.userId, now, "订单已退款，相关积分已扣回", "退款完成")
  },
}

const submission: Fulfillment = {
  id: "submission",
  paid(s, order, now) {
    const entry = s.submissions.find(e => e.orderId === order.id)
    if (!entry) return
    entry.status = "pending"
    log(s, order.userId, now, "展示申请已提交审核", "支付成功")
  },
  refunded(s, order, now) {
    const entry = s.submissions.find(e => e.orderId === order.id)
    if (!entry) return
    entry.status = "rejected"
    log(s, order.userId, now, "展示申请已退回并退款", "退款完成")
  },
}

function commissionTotals(s: DomainState, userId: string, now: number) {
  const invited = s.referrals.filter(r => r.invitedBy === userId).length
  let earned = 0, frozen = 0, pending = 0, paid = 0
  for (const { status, commission } of s.orders) {
    if (status !== "paid" || commission?.userId !== userId) continue
    if ((commission.availableAt ?? 0) > now) frozen += commission.amount
    else earned += commission.amount
  }
  for (const w of mine(s.withdrawals, userId)) {
    if (w.status === "pending") pending += w.amount
    if (w.status === "paid") paid += w.amount
  }
  return { invited, paid, pending, frozen, earned }
}

export function affiliate(s: DomainState, userId: string, now: number) {
  const { earned, ...totals } = s.affiliateTotals ?? commissionTotals(s, userId, now)
  return { ...totals, policy: policy(s), available: earned - totals.pending - totals.paid }
}

const commission: Fulfillment = {
  id: "commission",
  paid(s, order, now) {
    const { userId } = order
    const inviter = s.referrals.find(r => r.userId === userId)?.invitedBy
    if (!inviter || (order.currency ?? "USD") !== "USD") return
    const rules = policy(s)
    // 已退款的消费仍占用首购名额，避免退款后重复获取奖励。按实际入账顺序计数。
    const ordinal = s.paidCount !== undefined ? s.paidCount + 1 : s.orders.filter(o => o.userId === userId && o.paidAt !== undefined &&
      (o.currency ?? "USD") === "USD").length
    const limit = rules.mode === "first" ? 1 : rules.mode === "firstN" ? rules.firstN : Infinity
    const amount = Math.floor(order.amount * rules.basisPoints / 10000)
    if (ordinal <= limit && amount) {
      order.commission = { userId: inviter, amount, availableAt: now + rules.freezeDays * day }
      log(s, inviter, now, rules.freezeDays ? `推广佣金将在 ${rules.freezeDays} 天后解冻` :
        "受邀用户已付款，推广佣金已到账", "推广奖励")
    }
  },
  refunded(s, order, now) {
    if (!order.commission) return
    const { userId } = order.commission
    // 待支付申请按从新到旧撤销，已支付差额由今后的佣金冲抵。
    let { available } = affiliate(s, userId, now)
    for (const w of mine(s.withdrawals, userId)) {
      if (available >= 0) break
      if (w.status !== "pending") continue
      w.status = "rejected"
      available += w.amount
      log(s, userId, now, "退款后佣金不足，提现申请已撤销", "提现状态变更")
    }
    log(s, userId, now, "受邀用户订单已退款，相关佣金已撤回", "佣金调整")
  },
}

// 订阅先确定账期，积分批次沿用该账期的结束时间。
const handlers = new Map([subscription, credits, submission, commission].map(h => [h.id, h]))

// 在应用启动时注册。测试结束后可用返回的函数移除自己的处理器。
export function registerFulfillment(handler: Fulfillment) {
  const { id } = handler
  check(id.trim() && !handlers.has(id), "履约处理器编号为空或已注册")
  handlers.set(id, handler)
  return () => {
    if (handlers.get(id) === handler) handlers.delete(id)
  }
}

export function fulfill(phase: "paid" | "refunded", s: DomainState, order: Order, now: number) {
  for (const handler of handlers.values()) handler[phase](s, order, now)
}
