import { commission } from '../../domain/affiliate.ts'
import { affiliate, allocatePayment, partnerOperations } from "../../domain/affiliate.ts"
import { check, log, owned, requireItem } from "../../domain/model.ts"
import { bool, int, operation, sandbox, str } from '../../domain/operation.ts'
import { filters, page, read } from '../../domain/query.ts'
import type { TenonModule } from '../../domain/module.ts'

const id = str(), approve = bool, sensitive = { approval: true }

const actions = [
  ...partnerOperations,
  operation("user", "affiliate.withdraw", "申请佣金提现，金额为美元分",
    { amount: int(10_000_000), account: str(200) }, {}, (s, { user, now }, a) => {
      const account = affiliate(s, user.id, now)
      check(a.amount >= account.policy.minimum, "低于起提金额", 409)
      check(a.amount <= account.available, "可提现佣金不足", 409)
      const w = { ...owned(user.id, now), ...a, status: "pending" as const }
      s.withdrawals.unshift(w)
      s.events.push({ eventType: "affiliate.withdraw", userId: user.id, aggregateId: w.id, occurredAt: now,
        facts: { actorId: user.id, amount: w.amount, currency: "USD" } })
      log(s, user.id, now, { kind: 'withdrawal.requested', resourceId: w.id }, "提现申请已提交", "等待审核")
      return { id: w.id }
    }, sensitive),
  operation("admin", "affiliate.decide", "确认已打款或退回提现申请", { id, approve }, { reference: str(120) }, (s, { now, user, sandbox }, a) => {
    const w = requireItem(s.withdrawals.find(x => x.id === a.id))
    check(w.status === "pending", "申请已处理", 409)
    if (a.approve) {
      check(sandbox || a.reference, "请提供已完成的线下打款流水号")
      check(affiliate(s, w.userId, now).available >= 0, "可提现佣金不足", 409)
      allocatePayment(s, w, user.id, now, a.reference)
    }
    w.status = a.approve ? "paid" : "rejected"
    log(s, w.userId, now, { kind: a.approve ? 'withdrawal.paid' : 'withdrawal.rejected', resourceId: w.id }, a.approve ? "提现已打款" : "申请已驳回，佣金已退回", "提现状态变更")
  }, { browserOnly:true }),
]
const queries = [
  operation("admin", "affiliate.applications", "查询渠道申请、状态和审核意见", {}, { ...page, status: str(10, ["pending","approved","rejected"]) },
    (_s, _ctx, a) => a, { ...read, browserOnly: true }),
  operation("admin", "affiliate.payoutExport", "导出指定申请日期内的提现记录，不含收款账户",
    { start: str(10), end: str(10), zone: str(20, ["UTC", "Asia/Shanghai"]) }, {}, (_s, _ctx, a) => a, { ...read, browserOnly: true }),
  operation("admin", "affiliate.lines", "按订单查看佣金、渠道与打款分配", {}, { ...page, userId: str() }, (_s, _ctx, a) => a, { ...read, browserOnly: true }),
  operation("user", "affiliate.myLines", "查询本人佣金，不含买家账户", {}, page, (_s, {user}, a) => ({...a, userId: user.id}), read),
  operation("admin", "affiliate.withdrawals", "查询提现申请（含收款账户）", {}, { ...filters, status: str(10, ["pending","paid","rejected"]) },
    (_s, _ctx, a) => a, { ...read, browserOnly: true }),
]

export default {
  name: 'affiliate',
  actions, queries,
  services: { affiliate },
  fulfillment: [commission],
  signup(s, user, now, ref) {
    check(!s.referrals.some(r => r.userId === user.id), "已发放注册权益", 409)
    const parent = s.referrals.find(r => r.code === ref?.toUpperCase())
    const channel = s.channels?.find(v => v.id === ref?.toUpperCase() && v.status === "active")
    const invitedBy = channel?.userId ?? parent?.userId
    check(!invitedBy || invitedBy !== user.id, "不可邀请自己", 409)
    s.referrals.unshift({ ...owned(user.id, now), code: crypto.randomUUID().replaceAll("-", "").toUpperCase().slice(0, 16), invitedBy })
    if (channel) (s.sources ??= []).push({ ...owned(user.id, now), channelId: channel.id })
  },
} satisfies TenonModule
