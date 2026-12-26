import { domainModules, services } from './modules.ts'
import { enabled } from '../product.ts'
import { historySize, mine } from './model.ts'
import type { Context, ConversationSummary, DomainState, Order } from './model.ts'
import type { HistoryKey } from './query.ts'

export function publicOrder({ reference, commission, checkout, invoiceId, stripeRefund, ...order }: Order) {
  return { ...order,
    ...(order.status === 'pending' && checkout?.processing && { paymentProcessing: true }),
    ...(checkout?.mode && order.status === "pending" && { paymentMode: checkout.mode }), currency: order.currency ?? "USD", paymentProvider: checkout?.provider ?? (invoiceId && reference?.startsWith("stripe:") ? "stripe" : undefined), manualRenewal: (!!order.subscriptionId || !!order.promotion) && order.status === "pending" }
}
export function adminView(s: DomainState, ctx: Context) {
  return {
    plans: enabled('billing') ? services.catalog?.(s, ctx.providers?.cnyPrices) ?? [] : [],
    ...s.summary,
  }
}

export function workspace(s: DomainState, { user, now, providers }: Context) {
  const uid = user?.id ?? ""
  type Section = HistoryKey | "conversations"
  const hasMore = {} as Record<Section, boolean>
  function page<T>(key: Section, rows: T[]) {
    hasMore[key] = rows.length > historySize
    return rows.slice(0, historySize)
  }
  const { render, catalog, wallet, subscription, settings, membership, conversations, affiliate } = services
  const chats: (ConversationSummary & { turns?: ReturnType<NonNullable<typeof render>>[] })[] =
    s.conversationSummaries?.userId === uid ? s.conversationSummaries.items : conversations?.(mine(s.tasks, uid)) ?? []
  const held = s.walletTotals?.reserved ?? domainModules.reduce((sum, m) => sum + (m.creditHolds?.reserved(s, uid) ?? 0), 0)
  const { ledger, ...totals } = wallet?.(s, uid, now, held) ?? { ledger: [], balance: 0, reserved: 0 }
  return {
    lifetimeOrder: s.lifetimeOrder ? publicOrder(s.lifetimeOrder) : null,
    plans: enabled('billing') ? catalog?.(s, providers?.cnyPrices).filter(p => p.enabled) ?? [] : [],
    ...(enabled('billing') && settings?.(s)),
    ...(enabled('ai') && { costs: services.costs }),
    membership: (() => {
      const current = membership?.(s, uid, now) ?? null
      const trial = s.trials?.find(v => v.userId === uid && v.status === 'active' && v.expiresAt! > now)
      if (!trial || current?.status === 'active' || s.subscriptions.some(v => v.userId === uid && v.expiresAt > now)) return current
      return { id: trial.id, planId: trial.planId, name: trial.name, credits: trial.credits, expiresAt: trial.expiresAt!,
        createdAt: trial.acceptedAt!, source: 'trial', status: 'active' }
    })(),
    showcase: s.submissions.filter(e => e.status === "approved").map(({ id, title, body, url, cover, createdAt }) =>
      ({ id, title, body, url, cover, createdAt })),
    ...totals, ledger: page("ledger", ledger),
    orders: page("orders", mine(s.orders, uid)).map(publicOrder),
    subscription: subscription?.(s, uid, now),
    tasks: render ? page("tasks", mine(s.tasks, uid).filter(t => !t.conversationId)).map(render) : [],
    conversations: page("conversations", chats),
    tickets: page("tickets", mine(s.tickets, uid)),
    referralCode: s.referrals.find(r => r.userId === uid)?.code ?? "",
    ...(enabled('affiliate') && { affiliate: affiliate?.(s, uid, now) }),
    withdrawals: page("withdrawals", mine(s.withdrawals, uid)),
    submissions: page("submissions", mine(s.ownSubmissions ?? s.submissions, uid)),
    timeline: page("timeline", mine(s.timeline, uid)),
    unread: s.outbox.some(note => note.userId === uid && !note.read),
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
