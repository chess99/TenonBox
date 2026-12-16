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
  return { plans: catalog(s, ctx.providers?.cnyPrices), ...s.summary }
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
    submissions: mine(s.ownSubmissions ?? s.submissions, uid),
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
