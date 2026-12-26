import queries from './search.ts'
import { loadWallet, walletTotals } from './platform/db/wallet.ts'
import { loadSettlement } from './platform/db/settlement.ts'
import { sql } from 'drizzle-orm'
import type { ModuleStore } from '../../platform/module.ts'
import { check } from '../../platform/model.ts'
import { decode } from '../../platform/db/repo.ts'
import type { DomainState } from '../../domain/model.ts'
import type { Plan } from './domain/model.ts'
import { product } from '../../product.ts'
import { prepareCatalog } from './platform/db/catalog.ts'
import { registerBillingWrites } from './platform/db/writes.ts'
import { search } from '../../platform/db/search.ts'
import { catalog } from './domain/catalog.ts'
import { accessRoute } from './platform/access.ts'
import { accessRights, catalogPage, catalogPreview, codes, plan } from './platform/db/selection.ts'
import { businessRegister, signupCohorts } from './platform/db/business-insights.ts'
import { periodReport, type ReportInput } from './platform/db/period-report.ts'
import type { Filter } from '../../domain/query.ts'
const text = (value: unknown) => typeof value === 'string' ? value.trim() : ''
const newest = sql`ORDER BY created_at DESC, id DESC`

export default {
  name: 'billing',
  search: queries,
  async closeAccount(q, _id, space) {
    const [open] = await q.repo.rows(sql`SELECT 1 FROM orders WHERE workspace_id=${space} AND status='pending'
      UNION ALL SELECT 1 FROM subscriptions WHERE workspace_id=${space} AND expires_at>${q.now} LIMIT 1`)
    check(!open, '请先处理待付款订单或有效订阅', 409)
  },
  prepareSignup: q => q.config('signupSettings'),
  async firstAccount(q) {
    if (!q.s.domain.catalog && await prepareCatalog(q.repo, q.now)) q.s.domain.catalog = catalog(q.s.domain)
  },
  async workspace(q, { workspace, needs, first }) {
    const d = q.s.domain
    await accessRights(q, workspace)
    await walletTotals(q, workspace)
    if (needs('/settings/credits')) d.ledger = await first('ledger')
    if (needs('/settings/payments')) d.orders = await first('orders')
    d.subscriptions = await q.repo.list('subscriptions', sql`WHERE workspace_id=${workspace} ${newest} LIMIT 1`)
  },
  route: accessRoute,
  async page(q, { route, publicOnly, admin, summaryOnly }) {
    q.s.domain.catalog = []
    if (publicOnly) {
      if (route === '/pricing') await catalogPreview(q)
      if (route === '/') {
        const items = await q.repo.list<Plan>('plans', sql`WHERE enabled=${true} ORDER BY sort_order, id LIMIT 3`,
          sql`id,name,price,cny_price,credits,"interval",enabled`)
        await catalogPage(q, items, true)
      }
      if (route && ['/pricing','/help','/sign-up','/create','/'].includes(route)) await q.config('signupSettings')
      return
    }
    if (admin || route === undefined || ['/settings/billing','/pricing','/'].includes(route)) await catalogPreview(q)
    if (!summaryOnly && (admin || route === undefined ||
        ['/create','/studio','/','/pricing','/sign-up','/help','/settings/billing'].includes(route)))
      await q.config('signupSettings')
  },
  queries: {
    'billing.subscriptions': ({ q, raw }) => businessRegister(q.repo, 'billing.subscriptions', raw as Filter, q.now),
    'billing.creditLedger': ({ q, raw }) => businessRegister(q.repo, 'billing.creditLedger', raw as Filter, q.now),
    'billing.signupCohorts': ({ q, raw }) => signupCohorts(q.repo, raw as ReportInput & { days:number }, q.now),
    'billing.periodReport': ({ q, raw }) => periodReport(q.repo, raw as ReportInput),
    async 'billing.plans'({ q, raw, context }) {
      const filter = raw as Filter
      const page = await search(q.repo, 'billing.plans', filter)
      const { query, offset = 0, limit = 25 } = filter
      await catalogPage(q, page.items as Plan[], !page.total && !query)
      const items = catalog(q.s.domain, context.providers?.cnyPrices)
      return q.s.domain.catalog ? { ...page, items } : { total: items.length, items: items.slice(offset, offset + limit) }
    },
  },
  async prepare(q, name, input, id) {
    const { repo } = q, d = q.s.domain, item = text(input.id), user = text(input.userId)
    if (['billing.plan', 'billing.settings', 'redeem.create', 'redeem.campaignState', 'redeem.codeState'].includes(name))
      await repo.window?.global()
    if (['billing.promoCreate','billing.promoState','billing.promoQuote'].includes(name) || (name === 'billing.checkout' && input.promoCode)) {
      const code=text(input.promoCode ?? input.code).trim().toUpperCase()
      const old=await repo.rows(sql`SELECT * FROM promotions WHERE id=${code} ${repo.pg && name!=='billing.promoQuote' ? sql`FOR UPDATE` : sql``}`)
      d.promotions=old.map(r=>decode(r) as NonNullable<DomainState['promotions']>[number])
      const row=old[0]
      repo.window?.guard(row ? sql`EXISTS (SELECT 1 FROM promotions WHERE id=${code} AND status=${row.status} AND expires_at=${row.expires_at})` :
        sql`NOT EXISTS(SELECT 1 FROM promotions WHERE id=${code})`)
      if(name==='billing.promoCreate' || name==='billing.promoState') await repo.window?.global()
    }
    if (name === 'billing.promoQuote' || name === 'billing.promoCreate' || name === 'billing.plan' || name === 'billing.gift' || name === 'trial.invite' || (name === 'redeem.create' && input.planId))
      await plan(q, name === 'billing.plan' ? item : text(input.planId))
    switch (name) {
      case 'billing.settings': return q.config('signupSettings')
      case 'billing.checkout': case 'billing.renew': case 'billing.cancel': {
        const w = await q.space(id)
        d.subscriptions = await repo.list('subscriptions', sql`WHERE workspace_id=${w} ${newest} LIMIT 1`)
        if (name === 'billing.cancel') break
        const planId = name === 'billing.renew' ? d.subscriptions[0]?.planId : text(input.planId)
        await plan(q, planId ?? '')
        if (product.lifetime && planId === product.lifetime.id) {
          d.orders = await repo.list('orders', sql`WHERE workspace_id=${w} AND plan_id=${planId}
            AND status IN ('paid','pending')`)
        } else if (d.catalog?.[0]?.interval === 'once') {
          d.orders = await repo.list('orders', sql`WHERE workspace_id=${w} AND plan_id=${planId ?? ''}
            AND status='pending' AND ${repo.json('checkout_json','processing')} IS NOT NULL LIMIT 1`)
        } else d.orders = await repo.list('orders', sql`WHERE workspace_id=${w}
          AND "interval"<>'once' AND (status='pending' OR (status='paid' AND period_start>${q.now}))`)
        break
      }
      case 'billing.order':
        d.orders = await repo.list('orders', sql`WHERE id=${text(input.orderId)} AND workspace_id=${await q.space(id)} AND user_id=${id}`)
        break
      case 'billing.pay': return loadSettlement(q, sql`id=${text(input.orderId)} AND user_id=${id}`)
      case 'billing.refund': return loadSettlement(q, sql`id=${text(input.orderId)}`)
      case 'trial.invite': case 'trial.accept': case 'trial.revoke': {
        const target = name === 'trial.accept' ? id : user
        if (name !== 'trial.accept' && !(await q.users(sql`WHERE id=${target}`)).length) break
        if (name === 'trial.invite') check(!q.s.disabled[target], '账户已停用', 409)
        const w = await q.space(target)
        d.trials = await repo.list('trialInvitations', sql`WHERE workspace_id=${w} AND user_id=${target}
          AND (id=${item} OR (status='invited' AND invite_until>${q.now}) OR (status='active' AND expires_at>${q.now}))`)
        d.subscriptions = await repo.list('subscriptions', sql`WHERE workspace_id=${w} AND expires_at>${q.now}`)
        d.memberships = await repo.list('memberships', sql`WHERE workspace_id=${w} AND expires_at>${q.now} AND (starts_at IS NULL OR expires_at>starts_at)`)
        if (name !== 'trial.invite') await loadWallet(q, target, { batch: item })
        break
      }
      case 'credits.grant': case 'credits.deduct': case 'billing.gift':
        if (!(await q.users(sql`WHERE id=${user}`)).length) break
        if (name === 'billing.gift') d.memberships = await repo.list('memberships', sql`WHERE user_id=${user} AND (starts_at IS NULL OR expires_at>starts_at) ORDER BY expires_at DESC, created_at DESC, id DESC LIMIT 1`)
        return loadWallet(q, user)
      case 'redeem.campaignState':
        d.redeemCampaigns = await repo.list('redeemCampaigns', sql`WHERE id=${item}`)
        break
      case 'redeem.codeState':
        await codes(q, sql`WHERE code=${text(input.code).toUpperCase()} ${repo.pg ? sql`FOR UPDATE` : sql``}`)
        break
      case 'redeem.revoke': {
        if (!(await q.users(sql`WHERE id=${user}`)).length) break
        const w = await q.space(user)
        d.redeemClaims = await repo.list('redeemClaims', sql`WHERE code=${text(input.code).toUpperCase()}
          AND user_id=${user} AND workspace_id=${w} ${repo.pg ? sql`FOR UPDATE` : sql``}`)
        const grantId = d.redeemClaims[0]?.rights?.grantId
        if (!grantId || d.redeemClaims[0].rights?.revokedAt !== undefined) break
        d.memberships = await repo.list('memberships', sql`WHERE user_id=${user} AND workspace_id=${w}
          AND (id=${grantId} OR expires_at>${q.now})`)
        return loadWallet(q, user, { batch: grantId })
      }
      case 'credits.redeem': {
        const code = text(input.code).toUpperCase()
        await codes(q, sql`WHERE code=${code}`)
        if (!d.codes.length) break
        const campaignId = d.codes[0].campaignId
        if (campaignId) {
          d.redeemCampaigns = await repo.list('redeemCampaigns', sql`WHERE id=${campaignId} ${repo.pg ? sql`FOR SHARE` : sql``}`)
          d.redeemCampaignClaims = await repo.list('redeemCampaignClaims', sql`WHERE campaign_id=${campaignId} AND user_id=${id}`)
        }
        if ((await repo.rows(sql`SELECT 1 FROM redeem_claims WHERE code=${code} AND user_id=${id}`)).length)
          d.codes[0].usedBy.push(id)
        if (d.codes[0].planId) d.memberships = await repo.list('memberships', sql`WHERE user_id=${id} AND (starts_at IS NULL OR expires_at>starts_at) ORDER BY expires_at DESC, created_at DESC, id DESC LIMIT 1`)
        return loadWallet(q, id)
      }
    }
  },
  bind(s, unit, now) {
    registerBillingWrites(unit)
    unit.save('plans', () => s.domain.catalog?.map((plan, sortOrder) => ({sortOrder,...plan})))
    unit.save('promotions', () => s.domain.promotions)
    unit.save('subscriptions', () => s.domain.subscriptions)
    unit.save('orders', () => s.domain.orders.map(item => ({currency:'USD',...item})))
    unit.save('trialInvitations', () => s.domain.trials)
    unit.save('memberships', () => s.domain.memberships)
    unit.save('creditBatches', () => s.domain.batches.map(item => ({refunded:false,...item})))
    unit.append('creditLedger', () => s.domain.ledger)
    unit.save('redeemCampaigns', () => s.domain.redeemCampaigns)
    unit.save('redeemCodes', () => s.domain.codes.map(item => ({
      ...item, limitCount:item.limit, usedCount:item.usedCount ?? item.usedBy.length,
    })))
    unit.save('redeemClaims', () => {
      const claims = s.domain.redeemClaims ?? []
      return [...claims, ...s.domain.codes.flatMap(item => item.usedBy
        .filter(userId => !claims.some(claim => claim.userId === userId && claim.code === item.code))
        .map(userId => ({code:item.code,userId,claimedAt:now})))]
    })
    unit.append('redeemCampaignClaims', () => s.domain.redeemCampaignClaims)
  },
  summary: [
    sql`(SELECT COUNT(DISTINCT user_id) FROM orders) AS checkout`,
      sql`(SELECT COUNT(DISTINCT user_id) FROM orders WHERE paid_at IS NOT NULL) AS paid`,
  ],
} satisfies ModuleStore
