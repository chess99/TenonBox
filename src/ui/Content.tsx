import { Help, Info } from './Help'
import { Journal, Article, Posts, UseCases } from './Journal'
import { ApiExplorer } from './ApiExplorer'
import './content.css'
import { useState } from 'react'
import { Link } from '@tanstack/react-router'
import { ArrowUpRight, Plus, RefreshCw } from 'lucide-react'
import { Copy, Empty, Layout, Modal, Send, Status, date, stamp, money, useUi, values } from './common'
import { enabled, product, type Feature } from '../product'
import { articleOf } from './routes'
import { Tickets } from './Account'

function Showcase() {
  const {
    state: { user, data, sandbox, providers },
    t,
    run,
    pay,
    login,
  } = useUi()
  const [open, set] = useState(false)
  const domestic = (key: string) => key === 'alipay' || key === 'wechat'
  const cny = !sandbox && providers.payments.some(domestic) && providers.cnyPrices?.submission
  const usd = sandbox || providers.payments.some((p) => !domestic(p))
  const price = [usd && money(data.submissionPrice), cny && money(cny, 'CNY')].filter(Boolean).join(' / ')
  return (
    <Layout
      title={t('发现', 'Explore')}
      action={
        <button className="dark" onClick={() => (user ? set(true) : login())}>
          <Plus />
          {t('提交项目', 'Submit a project')}
        </button>
      }
    >
      <div className="columns">
        {data.showcase.map((s) => (
          <article key={s.id} className="stack card">
            <a target="_blank" rel="noopener noreferrer nofollow" href={s.url}>
              <h2>
                {s.title} <ArrowUpRight />
              </h2>
            </a>
            <p>{s.body}</p>
          </article>
        ))}
      </div>
      {!data.showcase.length && (
        <Empty>{t('还没有公开项目，欢迎提交第一份作品。', 'Be the first to share a project.')}</Empty>
      )}
      {data.submissions.length > 0 && (
        <>
          <h2>{t('我的提交', 'My submissions')}</h2>
          {data.submissions.map((s) => (
            <div className="card row" key={s.id}>
              <b>{s.title}</b>
              <Status value={s.status} />
              {s.status === 'unpaid' && <button onClick={() => pay(s.orderId)}>{t('继续支付', 'Pay')}</button>}
            </div>
          ))}
        </>
      )}
      {open && (
        <Modal title={t('提交项目', 'Submit project')} close={() => set(false)}>
          <form
            className="stack"
            onSubmit={(e) =>
              run('submission.create', values(e), (r) => {
                set(false)
                pay(r.orderId!)
              })
            }
          >
            <label>
              {t('项目名称', 'Project name')}
              <input name="title" required maxLength={150} />
            </label>
            <label>
              {t('网址', 'URL')}
              <input name="url" type="url" required placeholder="https://" />
            </label>
            <label>
              {t('简介', 'Description')}
              <textarea name="body" required maxLength={4000} />
            </label>
            <p>
              {t(
                '付款后进入审核，审核通过后公开展示。',
                'Projects are reviewed after payment and listed upon approval.',
              )}
            </p>
            <Send disabled={!price}>
              {price ? t('提交并支付', 'Submit and pay') + ' ' + price : t('在线支付暂未开放', 'Payments unavailable')}
            </Send>
          </form>
        </Modal>
      )}
    </Layout>
  )
}

function Access() {
  const {
    state: { user },
    t,
  } = useUi()
  return (
    <Layout title={t('账户中心', 'Account center')}>
      <section className="stack card">
        <img width="52" src="/tenon.svg" alt="" />
        {user ? (
          <>
            <h2>{user.name}</h2>
            <p>
              {user.email} · {user.verified ? t('已验证', 'Verified') : t('待验证', 'Not verified')}
            </p>
            <div className="group">
              <Link className="button dark" to="/settings">
                {t('账户设置', 'Account settings')}
              </Link>
              <Link className="button" to="/inbox">
                {t('通知', 'Inbox')}
              </Link>
            </div>
          </>
        ) : (
          <>
            <h2>{product.brand}</h2>
            <div className="group">
              <Link className="button dark" to="/login">
                {t('登录', 'Log in')}
              </Link>
              <Link className="button" to="/register">
                {t('创建账户', 'Create account')}
              </Link>
              <Link className="accent" to="/forgot">
                {t('找回密码', 'Reset password')}
              </Link>
            </div>
          </>
        )}
      </section>
    </Layout>
  )
}

export function Content({ missing = false }: { missing?: boolean }) {
  const { state, path, t, en } = useUi()
  if (!missing) {
    if (path === '/showcase') return <Showcase />
    if (path === '/cases') return <UseCases />
    if (path === '/docs' && product.preset === 'minimal') return <Access />
    if (path === '/api-explorer' || (path === '/docs' && product.preset === 'api')) return <ApiExplorer />
    if (path === '/docs' || path === '/help') return <Help key={String(en)} />
    if (['/privacy', '/terms', '/changelog'].includes(path)) return <Info />
    if (path === '/blog') return <Journal />
    const article = articleOf(state, path)
    if (article) return <Article post={article} />
  }
  return (
    <Layout title={t('找不到页面', 'Page not found')}>
      <Link to="/">{t('返回首页', 'Home')}</Link>
    </Layout>
  )
}

function Users() {
  const {
    state: { admin, user },
    run,
    t,
  } = useUi()
  const [search, filter] = useState(''),
    [id, select] = useState('')
  const target = admin!.users.find((u) => u.id === id)
  const users = admin!.users.filter((u) => (u.name + ' ' + u.email).toLowerCase().includes(search.toLowerCase()))
  return (
    <>
      <input
        type="search"
        placeholder={t('按昵称或邮箱搜索', 'Search names or emails')}
        value={search}
        onChange={(e) => filter(e.target.value)}
      />
      <div className="card list">
        {users.map((u) => (
          <div className="row" key={u.id}>
            <div>
              <strong>{u.name}</strong> · {u.role}
              <small>
                {u.email} · {date(u.createdAt)} ·{' '}
                {u.verified ? t('已验证', 'Verified') : t('未验证', 'Unverified')}
              </small>
            </div>
            <div className="group">
              {enabled('billing') && (
                <button onClick={() => select(u.id)}>{t('发放积分', 'Grant credits')}</button>
              )}
              {u.id !== user?.id && (
                <>
                  <button
                    onClick={() =>
                      confirm(t('确认变更此账户权限？', 'Change account role?')) &&
                      run('user.update', { id: u.id, role: u.role === 'admin' ? 'user' : 'admin' })
                    }
                  >
                    {u.role === 'admin' ? t('取消管理员', 'Remove admin') : t('设为管理员', 'Make admin')}
                  </button>
                  <button
                    onClick={() =>
                      confirm(t('确认变更账户状态？', 'Change account status?')) &&
                      run('user.update', { id: u.id, disabled: !u.disabledAt })
                    }
                  >
                    {u.disabledAt ? t('启用', 'Enable') : t('禁用', 'Disable')}
                  </button>
                </>
              )}
            </div>
          </div>
        ))}
        {!users.length && <Empty />}
      </div>
      {target && (
        <Modal title={t('发放积分', 'Grant credits')} close={() => select('')}>
          <p>{target.email}</p>
          <form
            className="stack"
            onSubmit={(e) => {
              const { amount, days, reason } = values(e)
              void run(
                'credits.grant',
                { userId: id, amount: +amount, days: days ? +days : undefined, reason: reason || undefined },
                () => select(''),
              )
            }}
          >
            <label>
              {t('积分', 'Credits')}
              <input name="amount" type="number" min="1" required />
            </label>
            <label>
              {t('有效期（天）', 'Valid for (days)')}
              <input name="days" type="number" min="1" max="3650" />
            </label>
            <label>
              {t('原因', 'Reason')}
              <input name="reason" maxLength={200} />
            </label>
            <Send>{t('确认发放', 'Confirm grant')}</Send>
          </form>
        </Modal>
      )}
    </>
  )
}
function Codes() {
  const {
    state: { data },
    run,
    t,
  } = useUi()
  return (
    <>
      <form
        className="card stack"
        onSubmit={(e) => {
          const { amount, limit, days } = values(e)
          void run('redeem.create', { amount: +amount, limit: +limit, days: +days })
        }}
      >
        <div className="columns">
          <label>
            {t('每次兑换积分', 'Credits per redemption')}
            <input name="amount" type="number" min="1" required />
          </label>
          <label>
            {t('可用次数', 'Redemption limit')}
            <input name="limit" type="number" min="1" max="100000" defaultValue={1} required />
          </label>
          <label>
            {t('有效期（天）', 'Valid for (days)')}
            <input name="days" type="number" min="1" max="3650" defaultValue={30} required />
          </label>
        </div>
        <Send>{t('生成兑换码', 'Create code')}</Send>
      </form>
      {data.admin!.codes.map((c) => (
        <div key={c.code} className="row card">
          <code>{c.code}</code>
          <span>
            {c.amount} {t('积分', 'credits')} · {c.used}/{c.limit} · {date(c.expiresAt)}
          </span>
          <Copy value={c.code} />
        </div>
      ))}
    </>
  )
}

export function Admin() {
  const {
    state: { admin, data, sandbox },
    t,
    run,
    refresh,
  } = useUi()
  const { orders, tickets, submissions, withdrawals, timeline, funnel } = data.admin!
  const { audit, agents, approvals, users } = admin!
  const [tab, select] = useState(0),
    [query, search] = useState('')
  const who = (id: string) => users.find((u) => u.id === id)?.email ?? id
  const tabs = [
    t('概览', 'Overview'),
    t('用户', 'Users'),
    t('订单', 'Orders'),
    t('兑换码', 'Codes'),
    t('工单', 'Support'),
    t('博客', 'Posts'),
    t('投稿', 'Submissions'),
    t('提现', 'Payouts'),
    t('审批', 'Approvals'),
    t('令牌', 'Agents'),
    t('审计', 'Audit'),
    t('服务', 'Services'),
    t('通知投递', 'Deliveries'),
  ]
  const modules: (Feature | null)[] = [
    null,
    null,
    'billing',
    'billing',
    'support',
    'content',
    'showcase',
    'affiliate',
    'agents',
    'agents',
    null,
    null,
    null,
  ]
  const decisions = (name: string, id: string) => (
    <div className="group">
      <button
        className="dark"
        onClick={() => confirm(t('确认通过并执行？', 'Approve and execute?')) && run(name, { id, approve: true })}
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
  const rows = [
    timeline.map((v) => (
      <div className="row" key={v.id}>
        <div>
          {v.body}
          <small>{who(v.userId)}</small>
        </div>
        <small>{stamp(v.createdAt)}</small>
      </div>
    )),
    [],
    orders.map((o) => (
      <div className="row" key={o.id}>
        <div>
          {who(o.userId)} · {o.planId} · {money(o.amount, o.currency)} <Status value={o.status} />
          <small>
            {stamp(o.createdAt)} · {o.id}
          </small>
        </div>
        {sandbox && o.status === 'paid' && (
          <button
            onClick={() =>
              confirm(t('确认全额退款？', 'Refund the entire order?')) && run('billing.refund', { orderId: o.id })
            }
          >
            {t('退款', 'Refund')}
          </button>
        )}
      </div>
    )),
    [],
    [],
    [],
    submissions.map((s) => (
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
    )),
    withdrawals.map((w) => (
      <div className="row" key={w.id}>
        <div>
          {money(w.amount)} · {w.account} <Status value={w.status} />
          <small>{who(w.userId)}</small>
        </div>
        {w.status === 'pending' && decisions('affiliate.decide', w.id)}
      </div>
    )),
    approvals.map((a) => (
      <div className="row" key={a.id}>
        <div>
          {a.operation} <Status value={a.status} />
          <small>
            {agents.find((v) => v.id === a.agentId)?.name} · {stamp(a.createdAt)}
          </small>
          <code>{JSON.stringify(a.input)}</code>
        </div>
        {a.status === 'pending' && decisions('approval.decide', a.id)}
      </div>
    )),
    agents.map((a) => (
      <div className="row" key={a.id}>
        <div>
          {a.name} · {who(a.userId)}
          <small>{a.scopes.join(' · ')}</small>
        </div>
        {a.revokedAt ? (
          <small>{t('已撤销', 'Revoked')}</small>
        ) : (
          <button onClick={() => confirm(t('确定撤销令牌？', 'Revoke key?')) && run('agent.revoke', { id: a.id })}>
            {t('撤销', 'Revoke')}
          </button>
        )}
      </div>
    )),
    audit
      .filter((a) =>
        [a.operation, a.userId, a.agentId, who(a.userId)].join(' ').toLowerCase().includes(query.toLowerCase()),
      )
      .map((a) => (
        <div className="row" key={a.id}>
          <div>
            {a.operation}
            <small>
              {who(a.userId)} · {a.agentId || 'Web'}
            </small>
          </div>
          <small>{stamp(a.createdAt)}</small>
        </div>
      )),
    (admin?.services || []).map((s) => (
      <div key={s.id} className="row">
        <b>{s.name}</b>
        <span>{s.configured ? t('已配置', 'Configured') : t('未配置', 'Not configured')}</span>
        {s.testable && (
          <button disabled={!s.configured} onClick={() => run('service.test', { id: s.id })}>
            {t('测试连接', 'Test connection')}
          </button>
        )}
      </div>
    )),
    (admin?.deliveries || []).map((item) => (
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
          <button onClick={() => run('delivery.retry', { id: item.id })}>{t('重新投递', 'Retry delivery')}</button>
        )}
      </div>
    )),
  ][tab]
  return (
    <Layout
      title={t('管理后台', 'Admin')}
      action={
        <button onClick={refresh}>
          <RefreshCw />
          {t('刷新', 'Refresh')}
        </button>
      }
    >
      <nav className="tabs admin-tabs">
        {tabs.map(
          (label, i) =>
            (!modules[i] || enabled(modules[i])) && (
              <button key={i} className={tab === i ? 'chosen' : ''} onClick={() => select(i)}>
                {label}
              </button>
            ),
        )}
      </nav>
      {tab === 0 && (
        <>
          <div className="columns metrics">
            {Object.entries(funnel).map(
              ([key, n], i) =>
                (i === 0 || (i === 1 ? enabled('ai') : enabled('billing'))) && (
                  <section key={key} className="card">
                    <small>{t(['注册用户', '已创作', '已下单', '已支付'][i], key)}</small>
                    <h1>{n}</h1>
                  </section>
                ),
            )}
          </div>
          <h2>{t('最近动态', 'Activity')}</h2>
        </>
      )}
      {tab === 10 && (
        <input
          value={query}
          type="search"
          onChange={(e) => search(e.target.value)}
          placeholder={t('按操作、账户或令牌筛选', 'Filter by operation, user or agent')}
        />
      )}
      {tab === 1 ? (
        <Users />
      ) : tab === 3 ? (
        <Codes />
      ) : tab === 4 ? (
        <Tickets tickets={tickets} admin />
      ) : tab === 5 ? (
        <Posts />
      ) : (
        <div className="card list">{rows.length ? rows : <Empty />}</div>
      )}
    </Layout>
  )
}
