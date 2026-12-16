import { enabled, type Feature } from '../product.ts'
import type { DomainState } from '../domain/index.ts'

const modules = new Map<string, Feature>([
  ['billing', 'billing'], ['credits', 'billing'], ['redeem', 'billing'], ['ai', 'ai'],
  ['post', 'content'], ['ticket', 'support'], ['submission', 'showcase'], ['affiliate', 'affiliate'],
  ['agent', 'agents'], ['approval', 'agents'],
])
export function available(name: string) {
  const feature = modules.get(name.split('.')[0])
  return !feature || enabled(feature)
}

// 为只读视图剔除关闭模块的数据，不影响下次启用时读取原始记录。
export function visible(state: DomainState): DomainState {
  const visible = { ...state }
  if (!enabled('ai')) visible.tasks = []
  if (!enabled('billing')) {
    visible.batches = []; visible.ledger = []; visible.orders = []
    visible.subscriptions = []; visible.codes = []; visible.memberships = []; visible.catalog = []
  }
  if (!enabled('content')) visible.posts = []
  if (!enabled('affiliate')) { visible.referrals = []; visible.withdrawals = [] }
  if (!enabled('showcase')) visible.submissions = []
  if (!enabled('support')) visible.tickets = []
  return visible
}
