import { useState, type ReactNode } from 'react'
import { useLocation, useNavigate } from '@tanstack/react-router'
import {
  ArrowUpRight,
  ArrowRight,
  BadgeCheck,
  BookOpen,
  Boxes,
  CircleDollarSign,
  ClipboardList,
  Gift,
  Headphones,
  History as HistoryIcon,
  KeyRound,
  LayoutDashboard,
  Mail,
  PanelLeft,
  Receipt,
  RefreshCw,
  Settings2,
  ShieldCheck,
  TicketCheck,
  Users,
  Wallet,
  Workflow,
  type LucideIcon,
} from 'lucide-react'
import { enabled, type Feature } from '../product'
import { Tickets } from './Support' // @only support
import { PresentationSettings } from './PresentationSettings'
import { SiteSettings } from './SiteSettings'
import { Roles, TeamUsers, TeamHistory, canVisit } from './Roles'
import { TeamTickets } from './Roles' // @only support
import { AdminList } from './AdminList'
import { PeriodReport } from './PeriodReport' // @only billing
import { PartnerReview, MarkPayout, PayoutExport, CommissionLines } from './PartnerOps' // @only affiliate
import { Catalog, Codes } from './AdminCommerce' // @only billing
import { Commission } from './AdminCommerce' // @only affiliate
import { History, People, UserDetails } from './AdminPeople'
import { useLocalOrder } from './AdminPeople' // @only showcase
import { Records } from './AdminPeople' // @only billing
import { Posts } from './Journal' // @only content
import { Modal, Status, money, stamp, useUi } from './common'
import type { Agent, Approval, Audit, Delivery, Submission, Ticket, Timeline, Withdrawal } from './common'
import './admin.css'

type MenuItem = [string, string, LucideIcon, Feature?]
type Choose = (id: string, status?: string) => void

function Overview({ choose }: { choose: Choose }) {
  const {
    t,
    state: { data },
  } = useUi()
  const [person, inspect] = useState('')
  const { overview, funnel } = data.admin!
  const metrics = [
    [t('注册用户', 'Registered'), funnel.registered, Users, 'users'],
    ...(enabled('ai') ? [[t('已创作用户', 'Creators'), funnel.generated, Workflow, 'tasks'] as const] : []),
    ...(enabled('billing')
      ? ([
          [t('下单用户', 'Ordered'), funnel.checkout, Receipt, 'orders'],
          [t('付费用户', 'Paying users'), funnel.paid, CircleDollarSign, 'payments'],
        ] as const)
      : []),
  ] as const
  const queue = [
    ...(enabled('support') ? [[t('未关闭工单', 'Open tickets'), overview.tickets, 'tickets', 'open'] as const] : []),
    ...(enabled('agents') ? [[t('待审批请求', 'Pending approvals'), overview.approvals, 'approvals', 'pending'] as const] : []),
    ...(enabled('showcase') ? [[t('待审投稿', 'Submissions'), overview.submissions, 'submissions', 'pending'] as const] : []),
    ...(enabled('affiliate') ? [[t('待处理提现', 'Payouts'), overview.withdrawals, 'affiliate', 'pending'] as const] : []),
    [t('投递失败', 'Failed deliveries'), overview.deliveries, 'deliveries', 'failed'],
  ] as const
  const { days } = overview
  const scale = Math.max(1, ...days.map((d) => Math.max(d.accounts, d.orders)))
  return (
    <>
      <div className="summary-stats">
        {metrics.map(([title, n, Icon, id]) => (
          <button onClick={() => choose(id)} key={id}>
            <small>
              <Icon />
              {title}
            </small>
            <strong>{n}</strong>
          </button>
        ))}
      </div>
      <div className="admin-split">
        <article className="card stack">
          <div className="row">
            <h2>{t('近七日', 'Last 7 days')}</h2>
            <div className="group legend">
              <small>{t('注册', 'Signups')}</small>
              {enabled('billing') && <small>{t('订单', 'Orders')}</small>}
            </div>
          </div>
          <div className="trend">
            {days.map((day) => (
              <div key={day.date}>
                <div className="bars">
                  <i style={{ height: (day.accounts / scale) * 100 + '%' }}>
                    <span>{day.accounts}</span>
                  </i>
                  {enabled('billing') && (
                    <i style={{ height: (day.orders / scale) * 100 + '%' }}>
                      <span>{day.orders}</span>
                    </i>
                  )}
                </div>
                <small>{day.date}</small>
              </div>
            ))}
          </div>
        </article>
        <article className="card">
          <h2>{t('待处理', 'Needs attention')}</h2>
          <div className="queue">
            {queue.map(([label, count, id, status]) => (
              <button key={id} onClick={() => choose(id, status)}>
                {label}
                <b className={count ? 'accent' : ''}>{count}</b>
                <ArrowRight />
              </button>
            ))}
          </div>
        </article>
      </div>
      {/* @module billing */}
      {enabled('billing') && <PeriodReport />}
      {/* @end */}
      <article className="card stack">
        <h2>{t('最近动态', 'Activity')}</h2>
        <AdminList<Timeline>
          operation="admin.activity"
          placeholder={t('搜索动态', 'Search activity')}
          pageSize={6}
          render={(events) => <History events={events} inspect={inspect} />}
        />
      </article>
      {person && <UserDetails id={person} close={() => inspect('')} />}
    </>
  )
}

// @module showcase
function SubmissionOrder({ orderId, userId, contentStatus, close }: {
  orderId: string; userId: string; contentStatus: Submission['status']; close: () => void
}) {
  const { t } = useUi()
  const { result, refresh } = useLocalOrder(orderId, userId)
  const record = typeof result === 'object' && result.order.planId === 'submission' ? result : undefined
  return (
    <Modal title={t('投稿订单', 'Submission order')} close={close}>
      <p>{t('内容状态（审核列表）', 'Content status (review list)')}: <Status value={contentStatus} /></p>
      <p>{t('这里只读取本站订单。本站状态不能确认支付渠道是否已完成退款。',
        'This only reads the site’s order record. Local status cannot confirm that the payment provider completed a refund.')}</p>
      <div className="row">
        <span role="status">
          {t('本地订单状态', 'Local order status')}: {record
            ? <Status value={record.order.status} />
            : result === 'error' ? t('读取失败，请重试', 'Could not read the order. Try again.')
              : result ? t('未知（无法查看此订单）', 'Unknown (order unavailable)')
                : t('正在读取…', 'Reading…')}
        </span>
        <button disabled={!result} onClick={refresh}>{t('刷新本地记录', 'Refresh local record')}</button>
      </div>
      {record && <small>{t('本地记录读取时间', 'Local record checked')}: {stamp(record.at)}</small>}
    </Modal>
  )
}

function SubmissionReviewRow({ submission: s }: { submission: Submission }) {
  const { t, run, busy, state: { admin, permissions = [] } } = useUi()
  const [decision, decide] = useState<'correct' | 'hide'>()
  const [note, writeNote] = useState('')
  const revision = s.reviewVersion ?? 0
  const [open, setOpen] = useState(false)
  const canReadOrder = Boolean(s.orderId && s.userId && (admin || permissions.includes('billing.orders')))
  return (
    <div className="row">
      <div>
        <a className="accent" href={s.url} target="_blank" rel="noreferrer">
          {s.title} <ArrowUpRight />
        </a>{' '}
        <span>{t('内容状态', 'Content status')}: <Status value={s.status} /></span>
        <p>{s.body}</p>
        <small>{s.email ?? s.userId}</small>
        <div>
          {canReadOrder
            ? <button className="plain accent" onClick={() => setOpen(true)}>
                {t('查看本地订单状态', 'Check local order status')}
              </button>
            : <small>{t('本地订单状态：未知', 'Local order status: Unknown')}</small>}
        </div>
        {s.reviewNote && <p>{t('编辑意见', 'Editor feedback')}: {s.reviewNote}</p>}
        {s.cover && s.cover !== 'none' && <div className={'listing-cover ' + s.cover} aria-label={t('投稿封面', 'Listing cover')} />}
      </div>
      <div className="group">
        {s.status === 'pending' && <>
          <button className="dark" disabled={busy} onClick={() => confirm(t('通过后会公开项目。继续吗？', 'Publish this listing?')) &&
            run('submission.review', { id: s.id, approve: true, revision })}>{t('通过', 'Approve')}</button>
          <button onClick={() => { writeNote(''); decide('correct') }}>{t('退回修改', 'Request changes')}</button>
        </>}
        {s.status === 'approved' && <button onClick={() => { writeNote(''); decide('hide') }}>{t('下架', 'Unpublish')}</button>}
      </div>
      {decision && <Modal title={decision === 'hide' ? t('下架投稿', 'Unpublish listing') : t('退回修改', 'Request changes')} close={() => decide(undefined)}>
        <form className="stack" onSubmit={e => {
          e.preventDefault()
          run(decision === 'hide' ? 'submission.unpublish' : 'submission.review', {
            id: s.id, revision, reason: note, ...(decision === 'correct' && { approve: false }),
          }, () => decide(undefined))
        }}>
          <label>{t('给作者的说明', 'Feedback for the author')}
            <textarea value={note} onChange={e => writeNote(e.target.value)} required maxLength={500} />
          </label>
          <p>{t('此操作不会退款。作者可按意见修改，沿用原订单再次送审。', 'This does not issue a refund. The author can revise and resubmit using the same order.')}</p>
          <button className="dark" disabled={busy || !note.trim()}>{t('确认并通知作者', 'Confirm and notify author')}</button>
        </form>
      </Modal>}
      {open && canReadOrder && <SubmissionOrder key={s.orderId + ':' + s.userId}
        orderId={s.orderId} userId={s.userId} contentStatus={s.status} close={() => setOpen(false)} />}
    </div>
  )
}
// @end

function Operations({ section, initial }: { section: string; initial?: string }) {
  const {
    state: { admin },
    run,
    t,
  } = useUi()
  function decisions(name: string, id: string) {
    return (
      <div className="group">
        <button
          className="dark"
          onClick={() =>
            confirm(t('确认通过并执行？', 'Approve and execute?')) && run(name, { id, approve: true })
          }
        >
          {
            name === 'affiliate.decide' ? t('确认已打款', 'Mark paid') : // @only affiliate
            t('通过', 'Approve')
          }
        </button>
        <button onClick={() => confirm(t('确认拒绝？', 'Reject request?')) && run(name, { id, approve: false })}>
            {t('拒绝', 'Reject')}
          </button>
      </div>
    )
  }
  switch (section) {
    // @module support
    case 'tickets':
      return (
        <AdminList<Ticket>
          operation="ticket.list"
          initial={initial}
          placeholder={t('搜索工单号、邮箱、主题或消息', 'Search ticket ID, email, subject or message')}
          labels={['open', 'closed']}
          render={(page) => (
            <div className="ticket-list">
              <Tickets tickets={page} admin />
            </div>
          )}
        />
      )
    // @end
    // @module content
    case 'posts':
      return <Posts />
    // @end
    // @module showcase
    case 'submissions':
      return (
        <AdminList<Submission>
          operation="submission.list"
          initial={initial}
          placeholder={t('搜索投稿名称、网址或邮箱', 'Search projects, URLs or emails')}
          labels={['unpaid', 'pending', 'correction', 'approved', 'withdrawn', 'rejected']}
          render={(page) => (
            <div className="list">
              {page.map((s) => (
                <SubmissionReviewRow key={s.id} submission={s} />
              ))}
            </div>
          )}
        />
      )
    // @end
    // @module affiliate
    case 'affiliate':
      return (
        <>
          <PartnerReview />
          <Commission />
          <CommissionLines />
          <PayoutExport />
          <h2>{t('提现申请', 'Payout requests')}</h2>
          <AdminList<Withdrawal>
            operation="affiliate.withdrawals"
            initial={initial}
            labels={['pending', 'paid', 'rejected']}
            placeholder={t('搜索收款账户或邮箱', 'Search payout account or email')}
            render={(page) => (
              <div className="list">
                {page.map((w) => (
                  <div className="row" key={w.id}>
                    <div>
                      {money(w.amount)} · {w.account} <Status value={w.status} />
                      <small>
                        {w.email ?? w.userId} · {stamp(w.createdAt)}
                      </small>
                    </div>
                    {w.status === 'pending' ? <MarkPayout payout={w} /> : w.transferReference && <code>{w.transferReference}</code>}
                  </div>
                ))}
              </div>
            )}
          />
        </>
      )
    // @end
    // @module agents
    case 'approvals':
      return (
        <AdminList<Approval>
          operation="approval.list"
          initial={initial}
          labels={['pending', 'approved', 'rejected']}
          placeholder={t('搜索操作、令牌或申请编号', 'Search operation, key or ID')}
          render={(page) => (
            <div className="list">
              {page.map((a) => (
                <div className="row" key={a.id}>
                  <div>
                    <b>{a.operation}</b> <Status value={a.status} />
                    <small>
                      {a.agentName ?? a.agentId} · {stamp(a.createdAt)}
                    </small>
                    <code>{JSON.stringify(a.input)}</code>
                    {a.quote && (
                      <p>
                        {t('报价', 'Quote')} · {JSON.stringify(a.quote)}
                      </p>
                    )}
                  </div>
                  {a.status === 'pending' && decisions('approval.decide', a.id)}
                </div>
              ))}
            </div>
          )}
        />
      )
    case 'agents':
      return (
        <AdminList<Agent>
          operation="agent.list"
          labels={['active', 'expired', 'revoked']}
          placeholder={t('搜索令牌名称、编号或邮箱', 'Search keys, IDs or email')}
          render={(page) => (
            <div className="list">
              {page.map((a) => (
                <div className="row" key={a.id}>
                  <div>
                    <b>{a.name}</b> · {a.email ?? a.userId}
                    <small>{a.scopes.join(' · ')}</small>
                  </div>
                  {a.revokedAt || a.expiresAt <= Date.now() ? (
                    <small>{a.revokedAt ? t('已撤销', 'Revoked') : t('已过期', 'Expired')}</small>
                  ) : (
                    <button
                      onClick={() =>
                        confirm(t('确定撤销令牌？', 'Revoke key?')) && run('agent.revoke', { id: a.id })
                      }
                    >
                      {t('撤销', 'Revoke')}
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        />
      )
    // @end
    case 'audit':
      return (
        <AdminList<Audit>
          operation="audit.list"
          placeholder={t('按操作、账户或令牌筛选', 'Filter by operation, user or agent')}
          render={(page) => (
            <div className="list">
              {page.map((a) => (
                <div className="row" key={a.id}>
                  <div>
                    {a.operation}
                    <small>
                      {a.email ?? a.userId} · {a.agentId || 'Web'}
                    </small>
                  </div>
                  <small>{stamp(a.createdAt)}</small>
                </div>
              ))}
            </div>
          )}
        />
      )
    case 'services':
      return (
        <AdminList
          rows={admin!.services ?? []}
          search={(s) => s.name}
          placeholder={t('搜索服务', 'Find a service')}
          render={(page) => (
            <div className="list">
              {page.map((s) => (
                <div key={s.id} className="row">
                  <b>{s.name}</b>
                  <span>{s.id === 'email'
                    ? s.configured
                      ? t('已配置，未验证送达', 'Configured; delivery not verified')
                      : t('账户邮件不可用或仅本地预览', 'Account email unavailable or local preview only')
                    : s.configured ? t('已配置', 'Configured') : t('未配置', 'Not configured')}</span>
                  {s.testable && (
                    <button disabled={!s.configured} onClick={() => run('service.test', { id: s.id })}>
                      {t('测试连接', 'Test connection')}
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        />
      )
    case 'deliveries':
      return (
        <AdminList<Delivery>
          operation="delivery.list"
          initial={initial}
          labels={['failed', 'pending', 'sent']}
          placeholder={t('搜索渠道、操作或编号', 'Search channel, operation or ID')}
          render={(page) => (
            <div className="list">
              {page.map((item) => (
                <div key={item.id} className="row">
                  <div>
                    <b>
                      {item.channel} · {item.operation}
                    </b>{' '}
                    <Status value={item.status} />
                    <small>
                      {stamp(item.createdAt)} · {t('尝试次数', 'Attempts')} {item.attempts}
                    </small>
                    {item.lastError && <p>{item.lastError}</p>}
                    {item.status !== 'sent' && item.nextAt > 0 && (
                      <small>
                        {t('自动重试', 'Retry scheduled')} · {stamp(item.nextAt)}
                      </small>
                    )}
                  </div>
                  {item.status === 'failed' && (
                    <button onClick={() => run('delivery.retry', { id: item.id })}>
                      {t('重新投递', 'Retry delivery')}
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        />
      )
    default:
      return null
  }
}

export function Admin() {
  const {
    t,
    refresh,
    state: { sandbox, admin, permissions = [] },
  } = useUi()
  const navigate = useNavigate()
  const selected = useLocation({ select: (location) => new URLSearchParams(location.searchStr).get('section') })
  const [initial, setInitial] = useState<string>()
  const [menu, show] = useState(false),
    [loading, spin] = useState(false)
  const groups: [string, MenuItem[]][] = [
    [
      t('工作区', 'Workspace'),
      [
        ['overview', t('概览', 'Overview'), LayoutDashboard],
        ['users', t('用户', 'Users'), Users],
        ['timeline', t('用户时间线', 'Timeline'), HistoryIcon],
        ['tasks', t('生成任务', 'Tasks'), Workflow, 'ai'], // @only ai
        ['tickets', t('工单', 'Support'), Headphones, 'support'], // @only support
      ],
    ],
    [
      t('商品与交易', 'Commerce'),
      [
        ['catalog', t('商品', 'Catalog'), Boxes, 'billing'], // @only billing
        ['orders', t('订单', 'Orders'), ClipboardList, 'billing'], // @only billing
        ['payments', t('支付记录', 'Payments'), Receipt, 'billing'], // @only billing
        ['refunds', t('退款记录', 'Refunds'), CircleDollarSign, 'billing'], // @only billing
        ['codes', t('兑换码', 'Codes'), Gift, 'billing'], // @only billing
        ['affiliate', t('佣金与提现', 'Referrals'), Wallet, 'affiliate'], // @only affiliate
      ],
    ],
    [
      t('内容', 'Content'),
      [
        ['posts', t('博客', 'Posts'), BookOpen, 'content'], // @only content
        ['submissions', t('投稿', 'Submissions'), TicketCheck, 'showcase'], // @only showcase
      ],
    ],
    [
      t('系统', 'System'),
      [
        ['roles', t('权限组', 'Roles'), ShieldCheck],
        ['approvals', t('审批', 'Approvals'), BadgeCheck, 'agents'], // @only agents
        ['agents', t('令牌', 'Agents'), KeyRound, 'agents'], // @only agents
        ['audit', t('审计', 'Audit'), HistoryIcon],
        ['services', t('服务', 'Services'), Settings2],
        ['presentation', t('站点设置', 'Site settings'), Settings2],
        ['settings', t('服务配置', 'Configuration'), KeyRound],
        ['deliveries', t('通知投递', 'Deliveries'), Mail],
      ],
    ],
  ]
  const allowed = ([key, , , feature]: MenuItem) =>
    (key !== 'presentation' || Boolean(admin?.listPageSize)) &&
    (key !== 'settings' || Boolean(admin?.settings && !sandbox)) &&
    (!feature || enabled(feature)) &&
    (admin ? key !== 'timeline' : canVisit(key, permissions))
  const choices = groups.flatMap(([, items]) => items).filter(allowed)
  if (!choices.length) return null
  const [id, title] = choices.find((item) => item[0] === selected) ?? choices[0]
  function choose(section: string, status?: string) {
    setInitial(status)
    show(false)
    void navigate({ to: '/admin', search: { section } })
    window.scrollTo(0, 0)
  }
  const nav = (
    <nav className="admin-nav">
      {groups.map(
        ([name, items]) =>
          items.some(allowed) && (
            <section key={name}>
              <small>{name}</small>
              {items.filter(allowed).map(([key, label, Icon]) => (
                <button key={key} aria-pressed={key === id} onClick={() => choose(key)}>
                  <Icon />
                  {label}
                </button>
              ))}
            </section>
          ),
      )}
    </nav>
  )
  let body: ReactNode
  switch (id) {
    case 'overview':
      body = <Overview choose={choose} />
      break
    case 'users':
      body = admin ? <People /> : <TeamUsers />
      break
    case 'timeline':
      body = <TeamHistory />
      break
    case 'presentation':
      body = <PresentationSettings />
      break
    case 'settings':
      body = <SiteSettings />
      break
    case 'roles':
      body = <Roles />
      break
    // @module content
    case 'posts':
      body = <Posts />
      break
    // @end
    // @module support
    case 'tickets':
      body = admin ? <Operations section={id} initial={initial} /> : <TeamTickets />
      break
    // @end
    // @module ai
    case 'tasks':
      body = <Records operation="ai.tasks" />
      break
    // @end
    // @module billing
    case 'orders':
    case 'payments':
    case 'refunds':
      body = <Records operation={('billing.' + id) as 'billing.orders' | 'billing.refunds' | 'billing.payments'} />
      break
    case 'codes':
      body = <Codes />
      break
    case 'catalog':
      body = <Catalog />
      break
    // @end
    default:
      body = admin ? <Operations section={id} initial={initial} /> : null
  }
  return (
    <div className="admin-shell">
      <aside>{nav}</aside>
      <main className="admin-panel">
        <div className="row admin-title">
          <div className="group">
            <button className="open-nav" title={t('打开管理导航', 'Open admin menu')} onClick={() => show(true)}>
              <PanelLeft />
            </button>
            <div>
              <small>
                {t('管理后台', 'Admin')}
                {sandbox && ' · ' + t('沙盒', 'Sandbox')}
              </small>
              <h1>{title}</h1>
            </div>
          </div>
          <button
            disabled={loading}
            onClick={async () => {
              spin(true)
              await refresh()
              spin(false)
            }}
          >
            <RefreshCw className={loading ? 'spin' : ''} />
            {t('刷新', 'Refresh')}
          </button>
        </div>
        <div className="stack" key={id + (initial ?? '')}>
          {body}
        </div>
      </main>
      {menu && (
        <Modal title={t('管理后台', 'Admin')} close={() => show(false)}>
          {nav}
        </Modal>
      )}
    </div>
  )
}
