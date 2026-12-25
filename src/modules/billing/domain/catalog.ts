import { failure, message } from '../../../contracts/messages.ts'
import { product } from '../../../product.ts'
import { check, day, log, owned, requireItem } from "../../../domain/model.ts"
import type { DomainState, Plan } from "../../../domain/model.ts"
import { bool, int, operation, str } from "../../../domain/operation.ts"
import { grant } from "./credits.ts"

const plans = [
  { id: "spark", name: "Spark", price: 900, credits: 100, interval: "once" },
  { id: "studio-month", name: "Studio", price: 1900, credits: 300, interval: "month" },
  { id: "studio-year", name: "Studio", price: 19000, credits: 3600, interval: "year" },
] as const
const submissionPrice = 500

export const settings = (s: DomainState) => s.settings ?? { signupCredits: product.lifetime ? 0 : 30, signupDays: 30, submissionPrice }
export function catalog(s: DomainState, prices: Record<string, number> = {}): Plan[] {
  const single = product.lifetime
  const list: Plan[] = s.catalog ?? (single
    ? [{ id:single.id, name:single.name, price:single.price, credits: 0, interval: 'once', enabled: true }]
    : plans.map(p => ({ ...p, enabled: true })))
  return list.map(p => ({ ...p, cnyPrice: ((single && p.id === single.id ? undefined : p.cnyPrice) ?? prices[p.id]) || undefined }))
}

export function effectivePrices(s: DomainState, prices: Record<string, number>) {
  const result: Record<string, number> = {}
  for (const plan of catalog(s, prices)) {
    if (plan.enabled && plan.cnyPrice) result[plan.id] = plan.cnyPrice
  }
  if (prices.submission) result.submission = prices.submission
  return result
}

export function membershipPlan(s: DomainState, id: string) {
  const chosen = requireItem(catalog(s).find(p => p.enabled && p.id === id))
  check(chosen.interval !== "once" || chosen.id === product.lifetime?.id, failure('error.membership.recurringRequired'))
  return chosen
}

export function membership(s: DomainState, userId: string, now: number) {
  const active = s.memberships?.filter(m => m.userId === userId && (m.startsAt === undefined || m.expiresAt > m.startsAt)).sort((a, b) => b.expiresAt - a.expiresAt || b.createdAt - a.createdAt)[0]
  return active ? { ...active, status: active.expiresAt > now ? "active" : "expired" } : null
}

function give(s: DomainState, userId: string, now: number, planId: string, name: string, credits: number,
              days: number, source: "gift" | "code", batchId?: string, creditDays?: number) {
  const prior = membership(s, userId, now)
  check(!prior || prior.status === "expired" || prior.planId === planId, failure('error.membership.active'), 409)
  const startsAt = Math.max(now, prior?.expiresAt ?? now)
  const expiresAt = startsAt + days * day
  check(Number.isSafeInteger(expiresAt) && expiresAt <= 8.64e15, failure('error.membership.expiryRange'))
  const row = { ...owned(userId, now), ...(batchId && { id: batchId }), planId, name, credits, startsAt, expiresAt, source }
  s.memberships ??= []
  s.memberships.unshift(row)
  if (credits) grant(s, userId, now, credits, message(source === 'gift' ? 'ledger.gift' : 'ledger.membership'), creditDays ? now + creditDays * day : expiresAt, undefined, batchId)
  log(s, userId, now, { kind: source === 'gift' ? 'membership.granted' : 'membership.redeemed', resourceId: row.id }, { name, days, amount: credits }, 'title.membership')
  return { id: row.id, expiresAt }
}

export const expected = { expectedPrice: int(100_000_000), expectedCredits: int(1_000_000, 0),
  expectedCnyPrice: int(100_000_000, 0) }
export function checkQuote(order: { amount: number; currency?: string; credits: number; cnyPrice?: number },
                          input: { expectedPrice?: number; expectedCredits?: number; expectedCnyPrice?: number }) {
  check((input.expectedPrice === undefined || (order.currency !== "CNY" && input.expectedPrice === order.amount)) &&
    (input.expectedCredits === undefined || input.expectedCredits === order.credits) &&
    (input.expectedCnyPrice === undefined || input.expectedCnyPrice === (order.cnyPrice ?? 0)),
    failure('error.quote.changed'), 409)
}

export function redemptionExposure(count: number, uses: number, amount: number, memberDays = 0) {
  const claims = count * uses
  return { claims, credits: claims * amount, memberDays: claims * memberDays, cap: 1_000_000, daysCap: 36_500 }
}

export const catalogActions = [
  operation("admin", "billing.plan", "创建或更新商品，价格单位为分", {
    id: str(32), name: str(80), price: int(100_000_000), credits: int(1_000_000, 0),
    interval: str(8, ["month", "year", "once"]), enabled: bool,
  }, { cnyPrice: int(100_000_000, 0) }, (s, { user, now }, a) => {
    check(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(a.id) && a.id !== "submission" &&
      !Object.hasOwn(Object.prototype, a.id), failure('error.plan.invalidId'))
    if (product.lifetime) check(a.id === product.lifetime.id && a.interval === 'once' && !a.credits && !a.cnyPrice,
      failure('error.plan.lifetimeRestricted'), 409)
    else check(a.credits > 0, failure('error.credits.positive'))
    s.catalog ??= catalog(s)
    const previous = s.catalog.find(p => p.id === a.id)
    check(!previous || previous.interval === a.interval, failure('error.plan.fixedInterval'), 409)
    const next = { ...a, interval: a.interval as Plan["interval"] }
    // 买断商品的人民币报价由渠道配置提供。历史写入的 0 也不能屏蔽当前配置。
    if (product.lifetime) {
      delete next.cnyPrice
      if (previous) delete previous.cnyPrice
    }
    if (previous) Object.assign(previous, next)
    else s.catalog.push(next)
    log(s, user.id, now, { kind: 'plan.updated', resourceId: a.id }, { name: a.id })
    return { id: a.id }
  }),
  operation("admin", "billing.settings", "调整注册赠送和展示申请价格", {
    signupCredits: int(1_000_000, 0), signupDays: int(3650), submissionPrice: int(100_000_000),
  }, {}, (s, { user, now }, a) => {
    check(!product.lifetime || !a.signupCredits, failure('error.signup.lifetimeCredits'))
    s.settings = a
    log(s, user.id, now, { kind: 'settings.billing' })
  }),
  operation("admin", "billing.gift", "赠送限时会员及方案积分", {
    userId: str(), planId: str(32), memberDays: int(3650),
  }, {}, (s, { now, users }, a) => {
    const user = requireItem(users.find(u => u.id === a.userId))
    const plan = membershipPlan(s, a.planId)
    return give(s, user.id, now, plan.id, plan.name, plan.credits, a.memberDays, "gift")
  }),
  operation("admin", "redeem.create", "批量创建积分码或限时会员码",
    { limit: int(100_000), days: int(3650) },
    { amount: int(), count: int(100), planId: str(32), memberDays: int(3650), expectedCredits: int(1_000_000, 0),
      creditDays: int(3650), campaignName: str(80), campaignPolicy: str(8, ['once', 'per-code']) }, (s, { now }, a) => {
      const count = a.count ?? 1
      const campaignId = count > 1 || a.campaignName || a.campaignPolicy ? crypto.randomUUID() : undefined
      if (product.lifetime) check(a.planId === product.lifetime.id && !a.creditDays, failure('error.redemption.lifetimeOnly'))
      check(a.amount ? !a.planId && !a.memberDays : a.planId && a.memberDays, failure('error.redemption.chooseBenefit'))
      const plan = a.planId ? membershipPlan(s, a.planId) : undefined
      check(a.expectedCredits === undefined || a.expectedCredits === (plan?.credits ?? a.amount), failure('error.redemption.quoteChanged'), 409)
      const gross = redemptionExposure(count, a.limit, plan?.credits ?? a.amount!, a.memberDays)
      check(gross.credits <= gross.cap && gross.memberDays <= gross.daysCap, failure('error.redemption.limit'), 400)
      if (campaignId) (s.redeemCampaigns ??= []).push({
        id: campaignId, name: a.campaignName ?? '', policy: a.campaignPolicy ?? 'once', status: 'active', createdAt: now,
      })
      const codes = Array.from({ length: a.count ?? 1 }, () => crypto.randomUUID().replaceAll("-", "").toUpperCase())
      const rows = codes.map(code => ({
        code, amount: plan?.credits ?? a.amount!, limit: a.limit, expiresAt: now + a.days * day, usedBy: [],
        ...(campaignId && { campaignId }),
        ...(a.creditDays && { creditDays: a.creditDays }),
        ...(plan && { planId: plan.id, planName: plan.name, memberDays: a.memberDays }),
      }))
      s.codes.unshift(...rows)
      return { code: codes[0], ...(a.count && { codes }), ...(campaignId && { campaignId }) }
    }),
  operation("admin", "redeem.campaignState", "设置兑换活动状态",
    { id: str(), status: str(6, ['active', 'paused']) }, {}, (s, _ctx, a) => {
      const campaign = requireItem(s.redeemCampaigns?.find(c => c.id === a.id))
      campaign.status = a.status
      return { campaignId: campaign.id, status: campaign.status }
    }),
  operation("admin", "redeem.codeState", "单独停用或恢复一枚兑换码；不影响已领取的权益",
    { code: str(), active: bool }, {}, (s, { user, now }, a) => {
      const row = requireItem(s.codes.find(c => c.code === a.code.toUpperCase()))
      if (a.active) delete row.disabledAt
      else row.disabledAt ??= now
      log(s, user.id, now, { kind: a.active ? 'redemption.enabled' : 'redemption.disabled' }, { name: row.code.slice(-6) })
      return { active: row.disabledAt === undefined }
    }),
  operation("admin", "redeem.revoke", "撤销一笔有归属记录的兑换，仅收回其未使用积分和未履行会员时间",
    { code: str(), userId: str() }, {}, (s, { user, now }, a) => {
      const claim = requireItem(s.redeemClaims?.find(c => c.code === a.code.toUpperCase() && c.userId === a.userId))
      const rights = claim.rights
      check(rights, failure('error.redemption.unverified'), 409)
      if (rights.revokedAt !== undefined) return { recovered: rights.recovered ?? 0, removedMs: rights.removedMs ?? 0, alreadyRevoked: true }
      const entitlement = s.memberships?.find(m => m.id === rights.grantId && m.userId === claim.userId && m.source === "code")
      const lot = s.batches.find(b => b.id === rights.grantId && b.userId === claim.userId && !b.orderId)
      check(lot || entitlement?.credits === 0, failure('error.redemption.noGrant'), 409)
      const recovered = lot?.remaining ?? 0
      if (lot) {
        lot.remaining = 0
        lot.expiresAt = Math.min(now, lot.expiresAt ?? now)
      }
      if (recovered) s.ledger.unshift({ ...owned(claim.userId, now), type: "revoke", amount: -recovered,
        sourceId: rights.grantId, reason: message('ledger.revoke') })
      let removedMs = 0
      const member = entitlement
      if (member && member.startsAt !== undefined && member.expiresAt > now) {
        let edge = member.expiresAt
        member.expiresAt = Math.max(member.startsAt, now)
        removedMs = edge - member.expiresAt
        // 只平移紧接在后且仍留有时长的同方案会员段，保留后来独立赠送或兑换的完整天数。
        const later = (s.memberships ?? []).filter(m => m.userId === claim.userId && m.id !== member.id &&
          m.planId === member.planId && m.startsAt !== undefined && m.expiresAt > m.startsAt)
          .sort((a, b) => a.startsAt! - b.startsAt!)
        for (const row of later) {
          if (row.startsAt !== edge) continue
          edge = row.expiresAt
          row.startsAt -= removedMs
          row.expiresAt -= removedMs
        }
      }
      Object.assign(rights, { revokedAt: now, revokedBy: user.id, recovered, removedMs })
      log(s, claim.userId, now, { kind: 'redemption.revoked', resourceId: rights.grantId }, { amount: recovered }, 'title.redemption')
      return { recovered, removedMs }
    }),
  operation("user", "credits.redeem", "兑换积分或限时会员", { code: str() }, {}, (s, { user, now }, a) => {
    const row = requireItem(s.codes.find(c => c.code === a.code.toUpperCase()))
    check(row.disabledAt === undefined && row.expiresAt > now && (row.usedCount ?? row.usedBy.length) < row.limit, failure('error.redemption.expired'), 409)
    check(!row.usedBy.includes(user.id), failure('error.redemption.used'), 409)
    const campaign = row.campaignId ? requireItem(s.redeemCampaigns?.find(c => c.id === row.campaignId)) : undefined
    check(!campaign || campaign.status === 'active', failure('error.redemption.paused'), 409)
    if (campaign?.policy === 'once') {
      const claims = s.redeemCampaignClaims ??= []
      check(!claims.some(c => c.campaignId === campaign.id && c.userId === user.id), failure('error.redemption.participated'), 409)
      claims.push({ campaignId: campaign.id, userId: user.id, code: row.code })
    }
    const grantId = crypto.randomUUID()
    if (row.planId) {
      check(row.memberDays && row.planName, failure('error.redemption.incomplete'), 409)
      give(s, user.id, now, row.planId, row.planName, row.amount, row.memberDays, "code", grantId, row.creditDays)
    } else {
      grant(s, user.id, now, row.amount, message('ledger.redeem'), row.creditDays ? now + row.creditDays * day : undefined, undefined, grantId)
      log(s, user.id, now, { kind: 'credits.redeemed', resourceId: grantId }, { amount: row.amount }, 'title.redeemed')
    }
    ;(s.redeemClaims ??= []).push({ code: row.code, userId: user.id, claimedAt: now, rights: { grantId } })
    row.usedBy.push(user.id)
    if (row.usedCount !== undefined) row.usedCount++
  }),
]

// 只提取审批人核价所需的字段。不得带入兑换码、支付凭证或随机生成的内部 ID。
export function approvalQuote(s: DomainState, name: string, input: Record<string, unknown>, result: unknown) {
  if (["billing.checkout", "billing.renew", "submission.create", "billing.pay", "billing.refund"].includes(name)) {
    const id = result && typeof result === "object" && "orderId" in result ? result.orderId : input.orderId
    const row = requireItem(s.orders.find(o => o.id === id))
    return {
      planId: row.planId, name: row.planName, interval: row.interval, credits: row.credits,
      price: row.amount, currency: row.currency ?? "USD", cnyPrice: row.cnyPrice,
    }
  }
  if (name === "redeem.create") {
    const plan = input.planId ? membershipPlan(s, String(input.planId).trim()) : undefined
    return { ...(plan && { planId: plan.id, name: plan.name, interval: plan.interval }),
      credits: plan?.credits ?? Number(input.amount), policy: input.campaignPolicy ?? 'once',
      gross: redemptionExposure(Number(input.count ?? 1), Number(input.limit), plan?.credits ?? Number(input.amount), Number(input.memberDays ?? 0)) }
  }
  if (name === "billing.gift" || name === "trial.invite") {
    const plan = membershipPlan(s, String(input.planId).trim())
    return { planId: plan.id, name: plan.name, interval: plan.interval, credits: plan.credits }
  }
  return undefined
}
