import { check, day, log, mine, owned, requireItem } from "./model.ts"
import { catalog, checkQuote, policy, settings } from "./catalog.ts"
import type { DomainState, Order } from "./model.ts"
import { grant, reclaim } from "./credits.ts"

export function subscription(s: DomainState, userId: string, now: number) {
  const current = s.subscriptions.find(sub => sub.userId === userId)
  if (!current) return null
  const status = current.expiresAt <= now ? "expired" : current.canceledAt !== undefined ? "canceled" : "active"
  const { stripeId, ...data } = current
  return { ...data, status, automatic: !!stripeId, cancelRequested: current.canceledAt !== undefined }
}

// UTC 自然月，月末订阅在较短月份落到当月最后一天，下一周期恢复锚点日期。
function periodEnd(start: number, months: number, anchor: number) {
  const dt = new Date(start)
  dt.setUTCMonth(dt.getUTCMonth() + months + 1, 0)
  dt.setUTCDate(Math.min(dt.getUTCDate(), new Date(anchor).getUTCDate()))
  return dt.getTime()
}

export function checkout(s: DomainState, userId: string, now: number, planId: string, renew: boolean,
                         prices: Record<string, number> | undefined, expected: Parameters<typeof checkQuote>[1]) {
  const plan = requireItem(catalog(s, prices).find(p => p.id === planId && p.enabled))
  const row: Order = {
    ...owned(userId, now), planId, planName: plan.name, credits: plan.credits, amount: plan.price, currency: "USD", cnyPrice: plan.cnyPrice,
    interval: plan.interval, status: "pending",
  }
  if (plan.interval !== "once") {
    const sub = subscription(s, userId, now)
    check(!sub?.automatic || (sub.cancelRequested && sub.expiresAt <= now), "请先停止自动续费并等待本期结束", 409)
    const pending = mine(s.orders, userId).find(o => o.interval !== "once" && o.status === "pending")
    if (pending) {
      check(pending.planId === planId, "已有其他订阅订单待支付", 409)
      checkQuote(pending, expected)
      return { orderId: pending.id }
    }
    if (sub && sub.expiresAt > now) {
      check(renew && sub.planId === planId, "订阅尚未到期，请使用续费入口", 409)
      check(!s.orders.some(o => o.subscriptionId === sub.id && o.status === "paid" && o.periodStart! > now),
        "本周期已续费", 409)
      row.subscriptionId = sub.id
      row.periodStart = sub.expiresAt
    }
  }
  checkQuote(row, expected)
  s.orders.unshift(row)
  log(s, userId, now, `创建 ${plan.name} 订单`)
  return { orderId: row.id }
}

export function createSubmission(s: DomainState, userId: string, now: number,
                                 info: { title: string; body: string; url: string }, cnyPrice?: number) {
  const order: Order = { ...owned(userId, now), amount: settings(s).submissionPrice, currency: "USD", cnyPrice, planId: "submission",
    credits: 0, interval: "once", status: "pending" }
  s.orders.unshift(order)
  const entry = { ...owned(userId, now), ...info, orderId: order.id, status: "unpaid" as const }
  s.submissions.unshift(entry)
  log(s, userId, now, "创建展示申请")
  return { id: entry.id, orderId: order.id }
}

function activate(s: DomainState, order: Order, now: number) {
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
}

export function pay(s: DomainState, order: Order, now: number, reference: string) {
  if (order.reference === reference) return {}
  check(order.status === "pending", "订单已结算", 409)
  check(!s.orders.some(o => o.reference === reference), "支付凭证已使用", 409)
  if (order.interval !== "once" && !order.invoiceId) activate(s, order, now)
  const { id, userId, credits } = order
  order.paidAt = now
  order.status = "paid"
  order.reference = reference
  if (credits) grant(s, userId, now, credits, "订单到账", order.periodEnd, id)
  const entry = s.submissions.find(e => e.orderId === id)
  if (entry) entry.status = "pending"
  const inviter = s.referrals.find(r => r.userId === userId)?.invitedBy
  if (inviter && (order.currency ?? "USD") === "USD") {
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
  }
  log(s, userId, now, entry ? "展示申请已提交审核" : `订单已支付，到账 ${credits} 点`, "支付成功")
  return {}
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

export function refund(s: DomainState, order: Order, now: number) {
  if (order.status === "refunded") return {}
  check(order.status === "paid", "仅已支付订单可退款", 409)
  order.status = "refunded"
  order.refundedAt = now
  reclaim(s, order.id, now)
  const entry = s.submissions.find(e => e.orderId === order.id)
  if (entry) entry.status = "rejected"
  if (order.subscriptionId) {
    const sub = requireItem(s.subscriptions.find(x => x.id === order.subscriptionId))
    const periods = s.orders.filter(o => o.subscriptionId === sub.id && o.status === "paid")
    sub.expiresAt = periods.reduce((end, o) => Math.max(end, o.periodEnd!), sub.createdAt)
    for (const pending of s.orders) {
      if (pending.subscriptionId === sub.id && pending.status === "pending") pending.periodStart = sub.expiresAt
    }
  }
  if (order.commission) {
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
  }
  log(s, order.userId, now, entry ? "展示申请已退回并退款" : "订单已退款，相关积分已扣回", "退款完成")
  return {}
}

export type Invoice = {
  orderId: string
  binding: string
  invoiceId: string
  stripeId: string
  reference: string
  start: number
  end: number
  initial: boolean
  amount: number
  interval: string
}

// 只按已支付发票发放。首张沿用结账订单，其余账期各建一单。
// 迟到的旧账期可以补记，但不能缩短当前权益、覆盖取消标记或重复发放。
export function payInvoice(s: DomainState, bill: Invoice, now: number) {
  const first = requireItem(s.orders.find(o => o.id === bill.orderId))
  check(first.checkout?.provider === "stripe" && first.checkout.automatic && first.checkout.key === bill.binding,
    "订阅和结账会话不符", 409)
  check(first.interval === bill.interval && first.interval !== "once" && first.amount === bill.amount,
    "订阅价格或间隔不符", 409)
  check(bill.start < bill.end && bill.start <= now + 300000, "账期不正确", 409)
  const replay = s.orders.find(o => o.invoiceId === bill.invoiceId)
  if (replay) {
    check(replay.reference === bill.reference && replay.periodStart === bill.start &&
      replay.periodEnd === bill.end && first.subscriptionId === replay.subscriptionId, "发票与历史记录不符", 409)
    return
  }
  let sub = s.subscriptions.find(x => x.stripeId === bill.stripeId)
  const { userId, planId, interval, amount, credits } = first
  let order: Order
  if (bill.initial) {
    check(!sub && first.status === "pending", "首次付款已处理", 409)
    sub = { ...owned(userId, now), planId, expiresAt: bill.end, stripeId: bill.stripeId }
    s.subscriptions.unshift(sub)
    order = first
  } else {
    check(sub && sub.id === first.subscriptionId, "首期支付尚未确认", 409)
    check(!s.orders.some(o => o.subscriptionId === first.subscriptionId && o.periodStart! < bill.end && o.periodEnd! > bill.start),
      "订阅账期重叠", 409)
    order = { ...owned(userId, now), planId, planName: first.planName, interval, amount, credits, status: "pending" }
    s.orders.unshift(order)
    sub.expiresAt = Math.max(sub.expiresAt, bill.end)
  }
  order.invoiceId = bill.invoiceId
  order.subscriptionId = sub.id
  order.periodStart = bill.start
  order.periodEnd = bill.end
  pay(s, order, now, bill.reference)
}

export function stopAutomatic(s: DomainState, stripeId: string, now: number) {
  const sub = s.subscriptions.find(x => x.stripeId === stripeId)
  check(sub, "首期支付尚未确认", 409)
  if (sub.canceledAt === undefined) {
    sub.canceledAt = now
    log(s, sub.userId, now, "Stripe 自动续费已关闭，本期权益保留至到期日", "已停止续费")
  }
}
