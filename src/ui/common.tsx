import { createContext, useContext, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { historySize, type ConversationSummary } from '../domain/model'
import { visible } from './routes'
import { Link } from '@tanstack/react-router'
import { Check, Clipboard, LoaderCircle, X } from 'lucide-react'
export type User = {
  id: string
  email: string
  name: string
  role: string
  disabledAt?: number
  verified: boolean
  createdAt: number
}
export type Task = {
  id: string
  kind: 'image' | 'text' | 'music' | 'video'
  provider?: string
  prompt: string
  style?: string
  status: string
  progress?: string
  output?: string
  error?: string
  createdAt: number
  cost: number
}
export type Plan = {
  enabled: boolean
  cnyPrice?: number
  id: string
  name: string
  price: number
  credits: number
  interval: string
}
export type Entry = { email?: string; userName?: string; id: string; userId: string; status: string; createdAt: number }
export type Order = Entry & {
  amount: number
  paidAt?: number
  refundedAt?: number
  planName?: string
  credits: number
  interval: string
  currency?: 'USD' | 'CNY'
  paymentProvider?: string
  cnyPrice?: number
  planId: string
  manualRenewal?: boolean
}
export type Ticket = Entry & { hasEarlier?: boolean; subject: string; messages: { userId: string; createdAt: number; body: string }[] }
export type Agent = Entry & { name: string; scopes: string[]; expiresAt: number; revokedAt?: number }
export type Submission = Entry & { title: string; url: string; body: string; orderId: string; cover?: string; reviewNote?: string; reviewVersion?: number }
export type Withdrawal = Entry & { account: string; amount: number; transferReference?: string }
export type Timeline = Entry & { body: string }
export type Post = { category?: string; id: string; title: string; slug: string; createdAt: number; updatedAt: number }
export type Summary = Post & { excerpt: string }
export type PostsPage = { items: Summary[]; categories: string[]; total: number }
export type ShowcaseItem = { cover?: string; id: string; title: string; url: string; body: string; createdAt: number }
export type ShowcasePage = { total: number; items: ShowcaseItem[] }
export type ArticleData = Post & { body: string; related: Summary[] }
type Lists = {
  conversations: ConversationSummary[]
  ledger: { id: string; createdAt: number; amount: number; reason: string; type: string }[]
  tasks: Task[]
  notifications: { id: string; createdAt: number; title: string; body?: string; read: boolean }[]
  orders: Order[]
  tickets: Ticket[]
  submissions: Omit<Submission, 'body'>[]
  withdrawals: Withdrawal[]
  timeline: Timeline[]
}
export type Delivery = {
  id: string
  channel: string
  operation: string
  status: string
  attempts: number
  createdAt: number
  nextAt: number
  lastError?: string
}
export type Approval = Entry & { agentId: string; agentName: string; operation: string; input: unknown; quote?: object }
export type Audit = Entry & { operation: string; agentId?: string }
export type RedeemCode = {
  planId?: string
  memberDays?: number
  code: string
  amount: number
  used: number
  limit: number
  expiresAt: number
}
export type State = {
  permissions?: string[]
  providers: {
    cnyPrices?: Record<string, number>
    payments: string[]
    stripeAuto: boolean
    replicate?: string[]
    models: string[]
    imageProviders?: string[]
    images: boolean
  }
  user: User | null
  sandbox: boolean
  accountMail: 'sandbox' | 'configured' | 'unavailable'
  oauth: string[]
  agents: Agent[]
  admin?: {
    settings?: { fields: import('./SiteSettings').SiteField[] }
    roles?: import('./Roles').Role[]
    roleScopes?: { name: string; description: string }[]
    services?: { id: string; name: string; configured: boolean; testable: boolean }[]
  }
  data: Lists & {
    plans: Plan[]
    signupCredits: number
    signupDays: number
    membership: {
      id: string
      planId: string
      name: string
      credits: number
      createdAt: number
      expiresAt: number
      status: string
      source: 'gift' | 'code' | 'trial'
    } | null
    balance: number
    reserved: number
    subscription: {
      planId: string
      automatic: boolean
      cancelRequested: boolean
      status: string
      expiresAt: number
    } | null
    hasMore: Record<keyof Lists, boolean>
    costs: Record<Task['kind'], number>
    referralCode: string
    affiliate: {
      frozen: number
      policy: { basisPoints: number; mode: string; firstN: number; freezeDays: number; minimum: number }
      invited: number
      available: number
      pending: number
      paid: number
    }
    submissionPrice: number
    showcase: ShowcaseItem[]
    admin?: {
      plans: Plan[]
      overview: {
        days: { date: string; accounts: number; orders: number }[]
        tickets: number
        approvals: number
        submissions: number
        withdrawals: number
        deliveries: number
      }
      funnel: Record<string, number>
    }
  }
}
export type Result = {
  id?: string
  qr?: string
  pending?: boolean
  status?: string
  error?: string
  url?: string
  token?: string
  orderId?: string
  order?: Order
  taskId?: string
  code?: string
  codes?: string[]
  mailAccepted?: boolean
  previewUrl?: string
}
type Ui = {
  state: State
  en: boolean
  t: (zh: string, en: string) => string
  go: (path: string) => void
  run: (name: string, params?: object, then?: (result: Result) => void) => Promise<void>
  busy: boolean
  refresh: () => Promise<void>
  pay: (orderId: string, order?: Order) => void
  initialPosts?: PostsPage
  initialShowcase?: ShowcasePage
  origin: string
  article: Remote<ArticleData>
  notify: (message: string) => void
  toast: string
  path: string
  login: (redirect?: string) => void
  previewUrl: string
  setPreviewUrl: (url: string) => void
}
export const Context = createContext<Ui | null>(null)
export const useUi = () => useContext(Context)!
export const money = (n: number, currency?: 'USD' | 'CNY') =>
  (currency === 'CNY' ? '¥' : '$') + (n / 100).toFixed(n % 100 === 0 ? 0 : 2)
const locale = () => typeof document === 'undefined' ? 'zh-CN' : document.documentElement.lang
export const date = (time: number) => new Date(time).toLocaleDateString(locale())
export const stamp = (time: number) => new Date(time).toLocaleString(locale())
export const statusNames: Record<string, string> = {
  verified: '已验证',
  disabled: '已停用',
  revoked: '已撤销',
  user: '普通用户',
  admin: '管理员',
  unverified: '未验证',
  sent: '已送达',
  unpaid: '待付款',
  pending: '待处理',
  paid: '已付款',
  refunded: '已退款',
  open: '进行中',
  closed: '已关闭',
  active: '生效中',
  canceled: '已取消',
  expired: '已过期',
  succeeded: '已完成',
  failed: '未完成',
  approved: '已通过',
  rejected: '已拒绝',
  withdrawn: '已下架',
  correction: '待修改',
}
export function Status({ value }: { value: string }) {
  const { t } = useUi()
  return <span className={'badge ' + value}>{t(statusNames[value] || value, value === 'correction' ? 'Changes requested' : value)}</span>
}
export function Busy() {
  return <LoaderCircle className="spin" size={18} aria-label="Loading" />
}
export function Copy({ value }: { value: string }) {
  const { t, notify } = useUi()
  const [done, set] = useState(false)
  return (
    <button
      type="button"
      className="icon"
      title={t('复制', 'Copy')}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value)
          set(true)
          setTimeout(() => set(false), 1500)
        } catch {
          notify(t('请选中文本复制', 'Select the text to copy it'))
        }
      }}
    >
      {done ? <Check /> : <Clipboard />}
    </button>
  )
}
export function Modal({
  title,
  children,
  close,
  wide = false,
}: {
  title: string
  children: ReactNode
  close: () => void
  wide?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const { t, toast } = useUi()
  useEffect(() => {
    const el = ref.current!
    el.showModal()
    return () => el.close()
  }, [])
  return (
    <dialog
      className={wide ? 'wide' : ''}
      ref={ref}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      aria-label={title}
      onClick={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <div className="modal-body stack">
        <div className="row">
          <h2>{title}</h2>
          <button className="icon" onClick={close} title={t('关闭', 'Close')}>
            <X />
          </button>
        </div>
        {children}
        {toast && (
          <small role="status" className="accent">
            {toast}
          </small>
        )}
      </div>
    </dialog>
  )
}
export function Empty({ children }: { children?: ReactNode }) {
  const { t } = useUi()
  return <div className="empty">{children ?? t('暂无记录', 'No records yet')}</div>
}
export function Send({
  children,
  variant = 'primary',
  disabled = false,
}: {
  children: ReactNode
  variant?: string
  disabled?: boolean
}) {
  const { busy } = useUi()
  return (
    <button disabled={disabled || busy} className={variant} type="submit">
      {busy && <Busy />}
      {children}
    </button>
  )
}
export function values(event: FormEvent<HTMLFormElement>) {
  event.preventDefault()
  return Object.fromEntries(new FormData(event.currentTarget)) as Record<string, string>
}
export function request(path: string, data?: object) {
  return sendRequest(path, JSON.stringify(data))
}

async function sendRequest(path: string, body?: string, signal?: AbortSignal) {
  const headers = { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() }
  const res = await fetch(
    '/api/' + path,
    body ? { method: 'POST', signal, headers, body } : { cache: 'no-store', signal },
  )
  const json = await res.json()
  if (!res.ok) throw Object.assign(new Error(json.error || res.statusText), { status: res.status })
  return json
}

type Remote<T> = { value?: T; error?: Error & { status?: number }; reload: () => void }
export function useRemote<T>(path: string, input?: object, version?: unknown, delay = 0): Remote<T> {
  const [attempt, retry] = useState(0)
  const body = JSON.stringify(input)
  const key = path + ':' + body
  const [result, set] = useState<{ key: string; version: unknown; value?: T; error?: Error }>()
  useEffect(() => {
    if (!path) {
      set(undefined)
      return
    }
    const controller = new AbortController()
    const timer = setTimeout(async () => {
      try {
        const value = await sendRequest(path, body, controller.signal)
        if (!controller.signal.aborted) set({ key, version, value })
      } catch (error) {
        if (!controller.signal.aborted) set({ key, version, error: error as Error })
      }
    }, delay)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [key, path, body, version, delay, attempt])
  return { ...(result?.key === key && result.version === version ? result : {}), reload: () => retry(n => n + 1) }
}

export function Retry({ error, reload }: Pick<Remote<unknown>, 'error' | 'reload'>) {
  const { t } = useUi()
  return <Empty>{error?.message} <button onClick={reload}>{t('重试', 'Retry')}</button></Empty>
}

export function Pager({ page, turn, more, label, loading }: {
  page: number; turn: (n: number) => void; more: boolean; label: string; loading?: boolean
}) {
  const { t } = useUi()
  if (!page && !more) return null
  return (
    <nav className="pager" aria-label={label}>
      <button disabled={!page} onClick={() => turn(page - 1)}>{t('上一页', 'Previous')}</button>
      <small>{loading ? <Busy /> : t(`第 ${page + 1} 页`, `Page ${page + 1}`)}</small>
      <button disabled={!more || loading} onClick={() => turn(page + 1)}>{t('下一页', 'Next')}</button>
    </nav>
  )
}

export function useHistoryPage<K extends keyof Lists>(key: K, label: string) {
  const { state } = useUi()
  const [page, turn] = useState(0)
  const initial = state.data[key]
  const fetchPage = page > 0 || key === 'notifications' || (key === 'tickets' && state.data.tickets.some(t => t.hasEarlier))
  const size = historySize
  const result = useRemote<{ items: Lists[K]; total: number }>(
    fetchPage ? 'actions/my.' + key : '', { limit: size, offset: page * size }, state,
  )
  const items = fetchPage ? result.value?.items : initial
  useEffect(() => {
    if (page && result.value && !result.value.items.length) turn(Math.max(0, Math.ceil(result.value.total / size) - 1))
  }, [page, result.value, size])
  const more = page ? (page + 1) * size < (result.value?.total ?? 0) : state.data.hasMore[key]
  const pager = (
    <>
      {result.error && <Retry {...result} />}
      {!items && !result.error && !page && <Busy />}
      <Pager label={label} page={page} turn={turn} more={more} loading={!items && !result.error} />
    </>
  )
  return { items: items ?? [] as Lists[K], pager, loading: !items, first: () => turn(0) }
}

export function Layout({ children, title, action }: { children: ReactNode; title: string; action?: ReactNode }) {
  const {
    t,
    path,
    state: { user, permissions },
  } = useUi()
  const links = [
    ['/studio', t('作品库', 'Library')], // @only ai
    ['/billing', t('账单与积分', 'Billing')], // @only billing
    ['/rewards', t('邀请奖励', 'Referrals')], // @only affiliate
    ['/support', t('支持工单', 'Support')], // @only support
    ['/settings', t('账户设置', 'Account')],
    ['/keys', t('访问令牌', 'API keys')], // @only agents
    ['/inbox', t('通知', 'Inbox')],
    ...(user?.role === 'admin' || permissions?.length ? [['/admin', t('管理后台', 'Admin')]] : []),
  ].filter(([href]) => visible(href))
  return (
    <div className="page stack">
      {links.some(([p]) => p === path) && (
        <nav className="tabs">
          {links.map(([p, label]) => (
            <Link key={p} to={p} className={path === p ? 'chosen' : ''}>
              {label}
            </Link>
          ))}
        </nav>
      )}
      <div className="row">
        <h1>{title}</h1>
        {action}
      </div>
      {children}
    </div>
  )
}
