import { createContext, useContext, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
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
  style: string
  status: string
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
export type Ticket = Entry & { subject: string; messages: { userId: string; createdAt: number; body: string }[] }
export type Agent = Entry & { name: string; scopes: string[]; expiresAt: number; revokedAt?: number }
export type Submission = Entry & { title: string; url: string; body: string; orderId: string }
export type Withdrawal = Entry & { account: string; amount: number }
export type Timeline = Entry & { body: string }
type Lists = {
  orders: Order[]
  tickets: Ticket[]
  submissions: Submission[]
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
      source: 'gift' | 'code'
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
    conversations?: { id: string; title: string; updatedAt: number; turns: Task[] }[]
    ledger: (Entry & { amount: number; reason: string; type: string })[]
    tasks: Task[]
    costs: Record<Task['kind'], number>
    posts: { category?: string; id: string; title: string; body: string; slug: string; createdAt: number }[]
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
    showcase: Submission[]
    notifications: (Entry & { title: string; body: string; read: boolean })[]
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
  url?: string
  token?: string
  orderId?: string
  taskId?: string
  code?: string
  codes?: string[]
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
  pay: (orderId: string) => void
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
export const date = (time: number) => new Date(time).toLocaleDateString(document.documentElement.lang)
export const stamp = (time: number) => new Date(time).toLocaleString(document.documentElement.lang)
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
}
export function Status({ value }: { value: string }) {
  const { t } = useUi()
  return <span className={'badge ' + value}>{t(statusNames[value] || value, value)}</span>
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
export function Layout({ children, title, action }: { children: ReactNode; title: string; action?: ReactNode }) {
  const {
    t,
    path,
    state: { user, permissions },
  } = useUi()
  const links = [
    ['/studio', t('作品库', 'Library')],
    ['/billing', t('账单与积分', 'Billing')],
    ['/rewards', t('邀请奖励', 'Referrals')],
    ['/support', t('支持工单', 'Support')],
    ['/settings', t('账户设置', 'Account')],
    ['/keys', t('访问令牌', 'API keys')],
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
