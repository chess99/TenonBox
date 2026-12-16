import { subscription } from "./commerce.ts"
import { affiliate } from "./fulfillment.ts"
import { wallet } from "./credits.ts"
import { catalog, membership, settings } from "./catalog.ts"
import { costs, historySize, mine } from "./model.ts"
import type { Context, ConversationSummary, DomainState, Order } from "./model.ts"
import { conversations } from "./generation.ts"
import type { HistoryKey } from "./queries.ts"
import { render } from "./render.ts"

export function publicOrder({ reference, commission, checkout, invoiceId, ...order }: Order) {
  return { ...order, currency: order.currency ?? "USD", paymentProvider: checkout?.provider, manualRenewal: !!order.subscriptionId && order.status === "pending" }
}
export function adminView(s: DomainState, ctx: Context) {
  return { plans: catalog(s, ctx.providers?.cnyPrices), ...s.summary }
}

export function workspace(s: DomainState, { user, now, providers }: Context) {
  const uid = user?.id ?? ""
  type Section = HistoryKey | "conversations"
  const hasMore = {} as Record<Section, boolean>
  function page<T>(key: Section, rows: T[]) {
    hasMore[key] = rows.length > historySize
    return rows.slice(0, historySize)
  }
  const chats: (ConversationSummary & { turns?: ReturnType<typeof render>[] })[] =
    s.conversationSummaries?.userId === uid ? s.conversationSummaries.items : conversations(mine(s.tasks, uid))
  const { ledger, ...totals } = wallet(s, uid, now)
  return {
    plans: catalog(s, providers?.cnyPrices).filter(p => p.enabled), costs, ...settings(s),
    membership: membership(s, uid, now),
    showcase: s.submissions.filter(e => e.status === "approved").map(({ id, title, body, url, createdAt }) =>
      ({ id, title, body, url, createdAt })),
    ...totals, ledger: page("ledger", ledger),
    orders: page("orders", mine(s.orders, uid)).map(publicOrder),
    subscription: subscription(s, uid, now),
    tasks: page("tasks", mine(s.tasks, uid).filter(t => !t.conversationId)).map(render),
    conversations: page("conversations", chats),
    tickets: page("tickets", mine(s.tickets, uid)),
    referralCode: s.referrals.find(r => r.userId === uid)?.code ?? "",
    affiliate: affiliate(s, uid, now),
    withdrawals: page("withdrawals", mine(s.withdrawals, uid)),
    submissions: page("submissions", mine(s.ownSubmissions ?? s.submissions, uid)),
    timeline: page("timeline", mine(s.timeline, uid)),
    notifications: page("notifications", mine(s.outbox, uid)),
    hasMore,
  }
}

export function view(s: DomainState, ctx: Context) {
  return {
    ...workspace(s, ctx),
    ...(ctx.user?.role === "admin" && { admin: adminView(s, ctx) }),
  }
}
