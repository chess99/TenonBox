import { operationOwners } from '../contracts/modules.ts'
import { enabled, type Feature } from '../product.ts'
import { providers } from '../providers/index.ts'
import { sandbox, type Settings } from './model.ts'
import { services as domainServices } from '../domain/modules.gen.ts'
import type { DomainState } from '../domain/index.ts'

export const featureFor = (name: string) => operationOwners.get(name) as Feature | undefined
export function available(name: string) {
  const feature = featureFor(name)
  return !feature || enabled(feature)
}

// 为只读视图剔除关闭模块的数据，不影响下次启用时读取原始记录。
export function visible(state: DomainState): DomainState {
  const visible = { ...state }
  if (!enabled('ai')) {
    visible.tasks = []
    delete visible.conversationSummaries
    if (visible.walletTotals) visible.walletTotals = { ...visible.walletTotals, reserved: 0 }
  }
  if (visible.summary) {
    visible.summary = structuredClone(visible.summary)
    const { funnel, overview } = visible.summary
    if (!enabled('ai')) funnel.generated = 0
    if (!enabled('billing')) {
      funnel.checkout = funnel.paid = 0
      for (const day of overview.days) day.orders = 0
    }
    if (!enabled('support')) overview.tickets = 0
    if (!enabled('agents')) overview.approvals = 0
    if (!enabled('showcase')) overview.submissions = 0
    if (!enabled('affiliate')) overview.withdrawals = 0
  }
  if (!enabled('billing')) {
    delete visible.walletTotals
    delete visible.lifetimeOrder
    visible.batches = []; visible.ledger = []; visible.orders = []
    visible.subscriptions = []; visible.codes = []; visible.trials = []; visible.memberships = []; visible.catalog = []
  }
  if (!enabled('content')) delete visible.article
  if (!enabled('affiliate')) { delete visible.affiliateTotals; visible.referrals = []; visible.withdrawals = [] }
  if (!enabled('showcase')) { visible.submissions = []; delete visible.ownSubmissions }
  if (!enabled('support')) visible.tickets = []
  return visible
}

// HTML 和会话接口共用公开字段白名单。
export function publicProviders(domain: DomainState, env: Settings) {
  const services = providers(env)
  return {
    cnyPrices: enabled('billing') && !sandbox(env) ? domainServices.effectivePrices?.(domain, services.cnyPrices) ?? {} : {},
    creemOneTimePlans:enabled('billing') && services.payments.includes('creem') ? services.oneTimePlans : [],
    creemAutoPlans:enabled('billing') && services.payments.includes('creem') ? services.recurringPlans : [],
    stripeAuto: enabled('billing') && services.stripeAuto, payments: enabled('billing') ? services.payments : [],
    chatModels: enabled('ai') ? (sandbox(env) ? ['sandbox:local'] : services.chatModels) : [],
    imageProviders: enabled('ai') ? services.imageProviders : [],
    replicate: enabled('ai') ? services.replicate : [],
    models: enabled('ai') ? services.models : [], images: enabled('ai') && services.images,
  }
}
