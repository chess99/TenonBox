import { affiliate, subscription } from "./commerce.ts"
import { wallet } from "./credits.ts"
import { catalog, membership, settings } from "./catalog.ts"
import { costs, mine } from "./model.ts"
import type { Context, DomainState, Order } from "./model.ts"
import { conversations } from "./generation.ts"
import { render } from "./render.ts"

function publicOrder({ reference, commission, checkout, invoiceId, ...order }: Order) {
  return { ...order, currency: order.currency ?? "USD", paymentProvider: checkout?.provider, manualRenewal: !!order.subscriptionId && order.status === "pending" }
}
export function adminView(s: DomainState, ctx: Context) {
  const count = (items: { userId: string }[]) => new Set(items.map(i => i.userId)).size
  return {
    plans: catalog(s, ctx.providers?.cnyPrices),
    orders: s.orders.map(publicOrder),
    tickets: s.tickets, withdrawals: s.withdrawals, submissions: s.submissions, timeline: s.timeline,
    codes: s.codes.map(({ usedBy, usedCount, ...code }) => ({ ...code, used: usedCount ?? usedBy.length })),
    funnel: {
      registered: s.registeredCount ?? ctx.users.length,
      generated: s.generatedCount ?? count(s.tasks.filter(t => t.status === "succeeded")),
      checkout: count(s.orders),
      paid: count(s.orders.filter(o => o.paidAt !== undefined)),
    },
  }
}

export function workspace(s: DomainState, { user, now, providers }: Context) {
  const uid = user?.id ?? ""
  return {
    plans: catalog(s, providers?.cnyPrices).filter(p => p.enabled), costs, ...settings(s),
    membership: membership(s, uid, now),
    posts: s.posts.map(({ userId, ...post }) => post),
    showcase: s.submissions.filter(e => e.status === "approved").map(({ id, title, body, url, createdAt }) =>
      ({ id, title, body, url, createdAt })),
    ...wallet(s, uid, now),
    orders: mine(s.orders, uid).map(publicOrder),
    subscription: subscription(s, uid, now),
    tasks: mine(s.tasks, uid).filter(t => !t.conversationId).map(render),
    conversations: conversations(mine(s.tasks, uid)),
    tickets: mine(s.tickets, uid),
    referralCode: s.referrals.find(r => r.userId === uid)?.code ?? "",
    affiliate: affiliate(s, uid, now),
    withdrawals: mine(s.withdrawals, uid),
    submissions: mine(s.submissions, uid),
    timeline: mine(s.timeline, uid),
    notifications: mine(s.outbox, uid),
  }
}

export function view(s: DomainState, ctx: Context) {
  return {
    ...workspace(s, ctx),
    ...(ctx.user?.role === "admin" && { admin: adminView(s, ctx) }),
  }
}
