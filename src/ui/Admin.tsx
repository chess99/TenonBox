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
import { Tickets } from './Account'
import { SiteSettings } from './SiteSettings'
import { Roles, TeamUsers, TeamHistory, TeamTickets, canVisit } from './Roles'
import { AdminList } from './AdminList'
import { Catalog, Codes, Commission } from './AdminCommerce'
import { History, People, Records } from './AdminPeople'
import { Posts } from './Journal'
import { Modal, Status, money, stamp, useUi } from './common'
import './admin.css'

type MenuItem = [string, string, LucideIcon, Feature?]
type Choose = (id: string) => void

function Overview({ choose }: { choose: Choose }) {
  const {
    t,
    state: { data, admin },
  } = useUi()
  const { orders, timeline, funnel, tickets, submissions, withdrawals } = data.admin!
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
    ...(enabled('support')
      ? [[t('未关闭工单', 'Open tickets'), tickets.filter((v) => v.status === 'open').length, 'tickets'] as const]
      : []),
    ...(enabled('agents')
      ? [
          [
            t('待审批请求', 'Pending approvals'),
            admin!.approvals.filter((v) => v.status === 'pending').length,
            'approvals',
          ] as const,
        ]
      : []),
    ...(enabled('showcase')
      ? [
          [
            t('待审投稿', 'Submissions'),
            submissions.filter((v) => v.status === 'pending').length,
            'submissions',
          ] as const,
        ]
      : []),
    ...(enabled('affiliate')
      ? [
          [
            t('待处理提现', 'Payouts'),
            withdrawals.filter((v) => v.status === 'pending').length,
            'affiliate',
          ] as const,
        ]
      : []),
    [
      t('投递失败', 'Failed deliveries'),
      admin!.deliveries?.filter((v) => v.status === 'failed').length ?? 0,
      'deliveries',
    ],
  ] as const
  const today = new Date()
  const days = Array.from({ length: 7 }, (_, i) => {
    const start = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 6 + i)
    const end = new Date(start)
    end.setDate(end.getDate() + 1)
    const inDay = ({ createdAt }: { createdAt: number }) =>
      createdAt >= start.getTime() && createdAt < end.getTime()
    return {
      date: start.getMonth() + 1 + '/' + start.getDate(),
      accounts: admin!.users.filter(inDay).length,
      orders: orders.filter(inDay).length,
    }
  })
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
            {queue.map(([label, count, id]) => (
              <button key={id} onClick={() => choose(id)}>
                {label}
                <b className={count ? 'accent' : ''}>{count}</b>
                <ArrowRight />
              </button>
            ))}
          </div>
        </article>
      </div>
      <article className="card stack">
        <h2>{t('最近动态', 'Activity')}</h2>
        <AdminList
          rows={timeline}
          search={(v) => v.body}
          pageSize={6}
          render={(events) => <History events={events} inspect />}
        />
      </article>
    </>
  )
}

function Operations({ section }: { section: string }) {
  const {
    state: { data, sandbox, admin },
    run,
    t,
  } = useUi()
  const { agents, approvals, audit, users } = admin!
  const { tickets, withdrawals, submissions } = data.admin!
  const who = (id: string) => users.find((u) => u.id === id)?.email ?? id
  function decisions(name: string, id: string) {
    return (
      <div className="group">
        <button
          className="dark"
          onClick={() =>
            confirm(t('确认通过并执行？', 'Approve and execute?')) && run(name, { id, approve: true })
          }
        >
          {name === 'affiliate.decide' ? t('确认已打款', 'Mark paid') : t('通过', 'Approve')}
        </button>
        {(sandbox || name !== 'submission.review') && (
          <button onClick={() => confirm(t('确认拒绝？', 'Reject request?')) && run(name, { id, approve: false })}>
            {t('拒绝', 'Reject')}
          </button>
        )}
      </div>
    )
  }
  switch (section) {
    case 'tickets':
      return (
        <AdminList
          rows={tickets}
          search={(v) => [v.id, v.subject, who(v.userId), ...v.messages.map((m) => m.body)].join(' ')}
          placeholder={t('搜索工单号、邮箱、主题或消息', 'Search ticket ID, email, subject or message')}
          status={(v) => v.status}
          labels={['open', 'closed']}
          render={(page) => (
            <div className="ticket-list">
              <Tickets tickets={page} admin />
            </div>
          )}
        />
      )
    case 'posts':
      return <Posts />
    case 'submissions':
      return (
        <AdminList
          rows={submissions}
          search={(s) => [s.id, s.url, s.title, who(s.userId)].join(' ')}
          placeholder={t('搜索投稿名称、网址或邮箱', 'Search projects, URLs or emails')}
          status={(s) => s.status}
          labels={['unpaid', 'pending', 'approved', 'rejected']}
          render={(page) => (
            <div className="list">
              {page.map((s) => (
                <div className="row" key={s.id}>
                  <div>
                    <a className="accent" href={s.url} target="_blank" rel="noreferrer">
                      {s.title} <ArrowUpRight />
                    </a>{' '}
                    <Status value={s.status} />
                    <p>{s.body}</p>
                    <small>{who(s.userId)}</small>
                  </div>
                  {s.status === 'pending' && decisions('submission.review', s.id)}
                </div>
              ))}
            </div>
          )}
        />
      )
    case 'affiliate':
      return (
        <>
          <Commission />
          <h2>{t('提现申请', 'Payout requests')}</h2>
          <AdminList
            rows={withdrawals}
            search={(w) => [w.id, w.account, who(w.userId)].join(' ')}
            labels={['pending', 'paid', 'rejected']}
            status={(w) => w.status}
            placeholder={t('搜索收款账户或邮箱', 'Search payout account or email')}
            render={(page) => (
              <div className="list">
                {page.map((w) => (
                  <div className="row" key={w.id}>
                    <div>
                      {money(w.amount)} · {w.account} <Status value={w.status} />
                      <small>
                        {who(w.userId)} · {stamp(w.createdAt)}
                      </small>
                    </div>
                    {w.status === 'pending' && decisions('affiliate.decide', w.id)}
                  </div>
                ))}
              </div>
            )}
          />
        </>
      )
    case 'approvals':
      return (
        <AdminList
          rows={approvals}
          search={(a) => [a.operation, a.agentId, a.id].join(' ')}
          labels={['pending', 'approved', 'rejected']}
          status={(a) => a.status}
          placeholder={t('搜索操作、令牌或申请编号', 'Search operation, key or ID')}
          render={(page) => (
            <div className="list">
              {page.map((a) => (
                <div className="row" key={a.id}>
                  <div>
                    <b>{a.operation}</b> <Status value={a.status} />
                    <small>
                      {agents.find((v) => v.id === a.agentId)?.name} · {stamp(a.createdAt)}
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
        <AdminList
          rows={agents}
          search={(a) => [a.name, a.id, who(a.userId)].join(' ')}
          placeholder={t('搜索令牌名称、编号或邮箱', 'Search keys, IDs or email')}
          render={(page) => (
            <div className="list">
              {page.map((a) => (
                <div className="row" key={a.id}>
                  <div>
                    <b>{a.name}</b> · {who(a.userId)}
                    <small>{a.scopes.join(' · ')}</small>
                  </div>
                  {a.revokedAt ? (
                    <small>{t('已撤销', 'Revoked')}</small>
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
    case 'audit':
      return (
        <AdminList
          rows={audit}
          search={(a) => [a.operation, a.userId, a.agentId, who(a.userId)].join(' ')}
          placeholder={t('按操作、账户或令牌筛选', 'Filter by operation, user or agent')}
          render={(page) => (
            <div className="list">
              {page.map((a) => (
                <div className="row" key={a.id}>
                  <div>
                    {a.operation}
                    <small>
                      {who(a.userId)} · {a.agentId || 'Web'}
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
          render={(page) => (
            <div className="list">
              {page.map((s) => (
                <div key={s.id} className="row">
                  <b>{s.name}</b>
                  <span>{s.configured ? t('已配置', 'Configured') : t('未配置', 'Not configured')}</span>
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
        <AdminList
          rows={admin!.deliveries ?? []}
          search={(v) => [v.channel, v.operation, v.id].join(' ')}
          labels={['failed', 'pending', 'sent']}
          status={(v) => v.status}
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
  const [menu, show] = useState(false),
    [loading, spin] = useState(false)
  const groups: [string, MenuItem[]][] = [
    [
      t('工作区', 'Workspace'),
      [
        ['overview', t('概览', 'Overview'), LayoutDashboard],
        ['users', t('用户', 'Users'), Users],
        ['timeline', t('用户时间线', 'Timeline'), HistoryIcon],
        ['tasks', t('生成任务', 'Tasks'), Workflow, 'ai'],
        ['tickets', t('工单', 'Support'), Headphones, 'support'],
      ],
    ],
    [
      t('商品与交易', 'Commerce'),
      [
        ['catalog', t('商品', 'Catalog'), Boxes, 'billing'],
        ['orders', t('订单', 'Orders'), ClipboardList, 'billing'],
        ['payments', t('支付记录', 'Payments'), Receipt, 'billing'],
        ['refunds', t('退款记录', 'Refunds'), CircleDollarSign, 'billing'],
        ['codes', t('兑换码', 'Codes'), Gift, 'billing'],
        ['affiliate', t('佣金与提现', 'Referrals'), Wallet, 'affiliate'],
      ],
    ],
    [
      t('内容', 'Content'),
      [
        ['posts', t('博客', 'Posts'), BookOpen, 'content'],
        ['submissions', t('投稿', 'Submissions'), TicketCheck, 'showcase'],
      ],
    ],
    [
      t('系统', 'System'),
      [
        ['roles', t('权限组', 'Roles'), ShieldCheck],
        ['approvals', t('审批', 'Approvals'), BadgeCheck, 'agents'],
        ['agents', t('令牌', 'Agents'), KeyRound, 'agents'],
        ['audit', t('审计', 'Audit'), HistoryIcon],
        ['services', t('服务', 'Services'), Settings2],
        ['settings', t('服务配置', 'Configuration'), KeyRound],
        ['deliveries', t('通知投递', 'Deliveries'), Mail],
      ],
    ],
  ]
  const allowed = ([key, , , feature]: MenuItem) =>
    (key !== 'settings' || Boolean(admin?.settings && !sandbox)) &&
    (!feature || enabled(feature)) &&
    (admin ? key !== 'timeline' : canVisit(key, permissions))
  const choices = groups.flatMap(([, items]) => items).filter(allowed)
  if (!choices.length) return null
  const [id, title] = choices.find((item) => item[0] === selected) ?? choices[0]
  function choose(section: string) {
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
    case 'settings':
      body = <SiteSettings />
      break
    case 'roles':
      body = <Roles />
      break
    case 'posts':
      body = <Posts />
      break
    case 'tickets':
      body = admin ? <Operations section={id} /> : <TeamTickets />
      break
    case 'tasks':
      body = <Records operation="ai.tasks" />
      break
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
    default:
      body = admin ? <Operations section={id} /> : null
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
        <div className="stack" key={id}>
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
