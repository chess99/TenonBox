import type { Fulfillment } from "./fulfillment.ts"
import { day, log, mine, type DomainState } from "./model.ts"
import { policy } from "./catalog.ts"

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

export const commission: Fulfillment = {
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
