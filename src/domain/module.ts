import type { Context, DomainState, Task, User, Order, Plan, ConversationSummary, Policy } from './model.ts'
import type { operation } from './operation.ts'

export type Action = ReturnType<typeof operation>
export type TenonModule = {
  name: string
  actions: Action[]
  queries: Action[]
  services?: Partial<Services>
  fulfillment?: { id:string; paid(s:DomainState, order:Order, now:number):undefined; refunded(s:DomainState, order:Order, now:number):undefined }[]
  signup?(s: DomainState, user: User, now: number, ref?: string): boolean | void
  beforeWrite?(s: DomainState, ctx: Context, name: string, input: Record<string, unknown>): void
}

type Rendered = Omit<Task,'holds'|'dispatchedAt'|'nextPollAt'|'predictionId'|'pollingAt'>
type Membership = NonNullable<DomainState['memberships']>[number]
export interface Services {
  catalog(s: DomainState, prices?: Record<string,number>): Plan[]
  effectivePrices(s: DomainState, prices: Record<string,number>): Record<string,number>
  settings(s: DomainState): NonNullable<DomainState['settings']>
  wallet(s: DomainState, id: string, now: number): {balance:number; reserved:number; ledger:DomainState['ledger']}
  membership(s: DomainState, id: string, now: number): (Membership & {status:string}) | null
  subscription(s: DomainState, id: string, now: number): (Omit<DomainState['subscriptions'][number],'stripeId'|'providerBinding'> & {status:string; automatic:boolean; provider?:string; cancelRequested:boolean}) | null
  approvalQuote(s: DomainState, name:string, input: Record<string,unknown>, result:unknown): Record<string,unknown> | undefined
  expire(s: DomainState, now:number): void
  settle(s: DomainState, task: Task, now:number, success:boolean, error?:string): void
  affiliate(s: DomainState, id:string, now:number): {available:number; policy:Policy; invited:number; paid:number; pending:number; frozen:number}
  render(task: Task): Rendered
  conversations(tasks: Task[]): (ConversationSummary & {turns:Rendered[]})[]
}
