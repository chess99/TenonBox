import type { CredentialVault } from './settings.ts'
import type { RoleGroup } from './roles.ts'
import { providers, type ProviderEnv } from '../providers/index.ts'
import { execute, initial, type Context, type User } from '../domain/index.ts'
import { HttpError, transaction, type Store } from './storage.ts'

export type Input = Record<string, unknown>
export type Settings = ProviderEnv & {
  ADMIN_EMAIL?: string; TENON_SANDBOX?: string; APP_URL?: string
  GOOGLE_CLIENT_ID?: string; GOOGLE_CLIENT_SECRET?: string
  GITHUB_CLIENT_ID?: string; GITHUB_CLIENT_SECRET?: string
  NOTIFY_WEBHOOK_URL?: string; NOTIFY_SECRET?: string
  FEISHU_WEBHOOK_URL?: string; WECOM_WEBHOOK_URL?: string
  TELEGRAM_BOT_TOKEN?: string; TELEGRAM_CHAT_ID?: string
  RESEND_API_KEY?: string; EMAIL_FROM?: string
  TENON_SETTINGS_ENABLED?: string; TENON_SETTINGS_KEY?: string
}
export type Session = { userId: string; digest: string; expiresAt: number }
export type Agent = { id: string; name: string; userId: string; digest: string; scopes: string[]; expiresAt: number; createdAt: number; revokedAt?: number }
type Approval = {
  id: string; agentId: string; operation: string; input: Input; createdAt: number; quote?: Input
  status: 'pending' | 'approved' | 'rejected'; decidedAt?: number
}
type Audit = { roleChange?: Input; id: string; userId: string; operation: string; agentId?: string; createdAt: number }
type Receipt = { key: string; hash: string; result: unknown; expiresAt: number }
export type Delivery = {
  id: string; operation: string; createdAt: number; channel: string
  status: 'pending' | 'failed' | 'sent'; attempts: number; nextAt: number; lastError?: string; lease?: string
}
export type State = {
  credentials?: CredentialVault
  roles: RoleGroup[]
  deliveries: Delivery[]
  domain: ReturnType<typeof initial>
  users: User[]
  admins: string[]
  disabled: Record<string, number>
  passwords: Record<string, string>
  sessions: Session[]
  codes: (Session & { purpose: 'reset' | 'verify' })[]
  agents: Agent[]
  approvals: Approval[]
  audit: Audit[]
  receipts: Receipt[]
}

export function empty(): State {
  return { roles: [], deliveries: [], domain: initial(), users: [], admins: [], disabled: {}, passwords: {}, sessions: [], codes: [], agents: [], approvals: [], audit: [], receipts: [] }
}
export function sandbox(env: Settings) { return env.TENON_SANDBOX === 'true' }
export function context(s: State, env: Settings, user: User | null): Context {
  return { user, users: s.users, now: Date.now(), sandbox: sandbox(env), providers: providers(env) }
}

function applyPolicy(s: State, store: Store) {
  s.roles ??= []
  s.deliveries ??= []
  s.admins ??= []
  s.disabled ??= {}
  for (const agent of s.agents) agent.expiresAt ??= agent.createdAt + 90 * day
  // 管理邮箱变更后，原管理员的现有会话和令牌在下一次请求即失去管理员权限。
  if (store.policy) for (const user of s.users) {
    user.role = user.verified && (user.email === store.policy.adminEmail || s.admins.includes(user.id)) ? 'admin' : 'user'
  }
  return s
}
export async function read(store: Store): Promise<State> {
  const { body } = await store.load()
  return applyPolicy(body ? JSON.parse(body) : empty(), store)
}
export function write<T>(store: Store, change: (s: State) => T) {
  return transaction(store, empty, s => {
    const now = Date.now()
    s.sessions = s.sessions.filter(v => v.expiresAt > now)
    s.codes = s.codes.filter(v => v.expiresAt > now)
    s.receipts = s.receipts.filter(v => v.expiresAt > now)
    const channels = store.policy?.channels
    const previous = s.audit[0]?.id
    const orders = channels?.length ? new Map(s.domain.orders.map(o => [o.id, o.status])) : null
    const result = change(applyPolicy(s, store))
    if (channels?.length && orders) {
      const enqueue = (operation: string) => {
        for (const channel of channels) s.deliveries.unshift({
          id: crypto.randomUUID(), channel, operation, createdAt: now, status: 'pending', attempts: 0, nextAt: now,
        })
      }
      for (const event of s.audit) {
        if (event.id === previous) break
        if (['auth.register', 'ticket.open', 'affiliate.withdraw', 'submission.create'].includes(event.operation))
          enqueue(event.operation)
      }
      for (const order of s.domain.orders) {
        if (orders.get(order.id) !== order.status && order.status !== 'pending') enqueue('order.' + order.status)
      }
    }
    return result
  })
}

export function record(s: State, userId: string, operation: string, agentId?: string, roleChange?: Input) {
  s.audit.unshift({ id: crypto.randomUUID(), userId, operation, agentId, roleChange, createdAt: Date.now() })
  if (s.audit.length > 1000) s.audit.length = 1000
}

export function check(ok: unknown, message: string, status = 400): asserts ok {
  if (!ok) throw new HttpError(status, message)
}
export function object(input: unknown): input is Input {
  return !!input && typeof input === 'object' && !Array.isArray(input)
}
export function nameOf(name: unknown) {
  check(typeof name === 'string' && name.trim().length && name.trim().length <= 60, '名称应为 1 至 60 个字符')
  return name.trim()
}
export function run(s: State, ctx: Context, name: string, input: Input) {
  try { return execute(s.domain, ctx, name, input) ?? {} }
  catch (error) {
    if (!(error instanceof Error) || error instanceof TypeError) throw error
    const status = 'status' in error && typeof error.status === 'number' ? error.status : 400
    throw new HttpError(status, error.message)
  }
}
export function cookieValue(req: Request, name: string) {
  return req.headers.get('cookie')?.split(';').map(v => v.trim()).find(v => v.startsWith(name + '='))?.slice(name.length + 1)
}
export function cookie(req: Request, name: string, value: string, age: number) {
  return name + '=' + value + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' + age +
    (new URL(req.url).protocol === 'https:' ? '; Secure' : '')
}
export const day = 86_400_000
export const secret = () => crypto.randomUUID().replaceAll('-', '') + crypto.randomUUID().replaceAll('-', '')
const encoder = new TextEncoder()
export function hex(buffer: ArrayBuffer) {
  return Array.from(new Uint8Array(buffer), v => v.toString(16).padStart(2, '0')).join('')
}
export async function sha(text: string) {
  return hex(await crypto.subtle.digest('SHA-256', encoder.encode(text)))
}

export async function throttle(store: Store, scope: string, max: number, ms = 60_000) {
  const until = (Math.floor(Date.now() / ms) + 1) * ms
  const count = await store.count(await sha(scope + ':' + until), until)
  check(count <= max, '请求过于频繁，请稍后再试', 429)
}
