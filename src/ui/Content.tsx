import { useEffect, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { ArrowUpRight, Plus, RefreshCw } from 'lucide-react'
import { Copy, Empty, Layout, Modal, Send, Status, date, stamp, money, useUi, values } from './common'
import { enabled, product, type Feature } from '../product'
import { articleOf } from './routes'
import { Tickets } from './Account'

function Showcase() {
  const {
    state: { user, data },
    t,
    run,
    pay,
    login,
  } = useUi()
  const [open, set] = useState(false)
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
            <Send>
              {t('提交并支付', 'Submit and pay')} {money(data.submissionPrice)}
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

function ApiConsole() {
  const {
    state: { user },
    t,
  } = useUi()
  const [ops, set] = useState<{ name: string; description: string; schema: object }[]>([])
  const [index, choose] = useState(0),
    [error, fail] = useState('')
  useEffect(() => {
    if (user)
      void fetch('/api/operations')
        .then((res) => res.json())
        .then((items) => {
          if (Array.isArray(items)) set(items)
          else fail(items.error)
        })
        .catch((e) => fail(e.message))
  }, [user])
  const op = ops[index]
  const endpoint = location.origin + '/api/actions/' + (op?.name ?? 'workspace.read')
  const example = `curl -X POST "${endpoint}" -H "Authorization: Bearer $TENON_KEY" -H "Content-Type: application/json" -H "X-Preview: true" -d '{}'`
  return (
    <article className="card stack">
      <div className="row">
        <h2>{t('API 浏览器', 'API explorer')}</h2>
        <Link className="button primary" to={user ? '/keys' : '/login'}>
          {user ? t('管理令牌', 'Manage keys') : t('登录查看权限', 'Log in for permissions')}
        </Link>
      </div>
      {error && <p>{error}</p>}
      {op && (
        <>
          <label>
            {t('可用操作', 'Available operations')}
            <select onChange={(e) => choose(+e.target.value)} value={index}>
              {ops.map((o, i) => (
                <option key={o.name} value={i}>
                  {o.name}
                </option>
              ))}
            </select>
          </label>
          <p>{op.description}</p>
          <details>
            <summary>{t('参数结构', 'Request schema')}</summary>
            <code className="prose">{JSON.stringify(op.schema, null, 2)}</code>
          </details>
        </>
      )}
      <small>{t('预览调用 · 按参数结构填写请求体', 'Preview request · Supply the body per schema')}</small>
      <div className="group">
        <code>{example}</code>
        <Copy value={example} />
      </div>
    </article>
  )
}
function Docs() {
  const {
    t,
    state: { sandbox },
  } = useUi()
  const example = JSON.stringify(
    { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'workspace.read', arguments: {} } },
    null,
    2,
  )
  if (product.preset === 'minimal') return <Access />
  return (
    <Layout title={product.preset === 'api' ? t('API 控制台', 'API console') : t('使用文档', 'Documentation')}>
      {product.preset === 'api' && <ApiConsole />}
      {enabled('ai') && (
        <>
          <article className="card stack">
            <h2>{t('创建第一张海报', 'Your first poster')}</h2>
            <p>
              {t(
                '在创作台输入标题，另起一行描述画面。选择视觉风格和画幅后，右侧画布会显示预览。生成后可在作品库下载成品，或重新编辑。',
                'Enter your title on the first line and describe the scene below. Pick a style and ratio to preview the composition. Generate to save a copy to your library for download or remixing.',
              )}
            </p>
            {sandbox && (
              <p>
                {t(
                  '当前为沙盒环境。海报由本地版画引擎绘制，文字、旋律与动画由内置规则生成，支付仅用于体验。',
                  'In this sandbox, posters use a local illustration engine. Text, audio and animations use built-in rules. Payments are simulated.',
                )}
              </p>
            )}
            <Link className="accent" to="/">
              {t('打开创作台', 'Open studio')} →
            </Link>
          </article>
          <article className="card stack">
            <h2>{t('积分与订阅', 'Credits and subscriptions')}</h2>
            <p>
              {t(
                '新用户获得 30 积分，30 天内有效。提交任务时先预占积分，失败后自动释放。取消订阅后，本期权益持续至到期日。',
                'New accounts get 30 credits for 30 days. Credits are reserved at submission and released if a task fails. Canceled plans keep their benefits through the current period.',
              )}
            </p>
            <Link className="accent" to="/billing">
              {t('查看账单', 'View billing')} →
            </Link>
          </article>
        </>
      )}
      {enabled('billing') && !enabled('ai') && (
        <article className="card stack">
          <h2>{t('积分与订阅', 'Credits and subscriptions')}</h2>
          <p>
            {t(
              '注册赠送积分在 30 天内有效。单次购买积分长期有效，订阅按期发放积分，需手动续订。',
              'Signup credits expire in 30 days. Purchased packs do not expire. Subscriptions renew manually.',
            )}
          </p>
          <Link to="/billing" className="accent">
            {t('查看账单', 'Billing')} →
          </Link>
        </article>
      )}
      {enabled('agents') && (
        <article className="card stack">
          <h2>API & MCP</h2>
          <p>
            {t(
              '在访问令牌页面创建令牌并选择权限，通过 Authorization: Bearer 传入。写操作需提供唯一 Idempotency-Key。使用 X-Preview: true 可预览操作结果。敏感操作需要管理员审批。',
              'Create a scoped key and pass it as an Authorization: Bearer token. Writes require a unique Idempotency-Key. Send X-Preview: true for a dry run. Sensitive actions require approval.',
            )}
          </p>
          <code>POST {location.origin}/api/mcp</code>
          <div className="row">
            <code className="prose">{example}</code>
            <Copy value={example} />
          </div>
          <div className="group">
            <Link to="/keys" className="button">
              {t('管理令牌', 'Manage keys')}
            </Link>
            <a className="button" href="/api/openapi.json">
              OpenAPI <ArrowUpRight />
            </a>
          </div>
        </article>
      )}
    </Layout>
  )
}

export function Content({ missing = false }: { missing?: boolean }) {
  const {
    path,
    t,
    state,
    state: { data },
  } = useUi()
  if (missing)
    return (
      <Layout title={t('找不到页面', 'Page not found')}>
        <Link to="/">{t('返回首页', 'Home')}</Link>
      </Layout>
    )
  if (path === '/showcase') return <Showcase />
  if (path === '/docs') return <Docs />
  if (path === '/blog')
    return (
      <Layout title={t('博客', 'Blog')}>
        {data.posts.map((p) => (
          <Link to={'/blog/' + encodeURIComponent(p.slug)} key={p.id} className="card stack">
            <small>{date(p.createdAt)}</small>
            <h2>{p.title}</h2>
            <p>
              {p.body.slice(0, 150)}
              {p.body.length > 150 ? '…' : ''}
            </p>
          </Link>
        ))}
        {!data.posts.length && (
          <article className="card stack">
            <h2>{t('暂无文章', 'No articles yet')}</h2>
            {state.admin ? (
              <Link className="accent" to="/admin">
                {t('前往管理后台发布文章', 'Publish from Admin')} →
              </Link>
            ) : (
              enabled('showcase') && (
                <Link className="accent" to="/showcase">
                  {t('浏览项目或提交你的作品', 'Explore or submit your project')} →
                </Link>
              )
            )}
          </article>
        )}
      </Layout>
    )
  const article = articleOf(state, path)
  if (article)
    return (
      <Layout title={article.title}>
        <small>{date(article.createdAt)}</small>
        <article className="prose card">{article.body}</article>
        <Link to="/blog">← {t('博客', 'Blog')}</Link>
      </Layout>
    )
  return (
    <Layout title={t('找不到页面', 'Page not found')}>
      <Link to="/">{t('返回首页', 'Home')}</Link>
    </Layout>
  )
}

function Posts() {
  const {
    state: {
      data: { posts },
    },
    t,
    run,
  } = useUi()
  const [editing, set] = useState('')
  const post = posts.find((p) => p.id === editing)
  return (
    <>
      <button className="dark" onClick={() => set('new')}>
        <Plus />
        {t('新建文章', 'New post')}
      </button>
      {posts.map((p) => (
        <div className="row card" key={p.id}>
          <Link to={'/blog/' + encodeURIComponent(p.slug)}>{p.title}</Link>
          <div className="group">
            <button onClick={() => set(p.id)}>{t('编辑', 'Edit')}</button>
            <button
              onClick={() => confirm(t('确定移除文章？', 'Remove post?')) && run('post.remove', { id: p.id })}
            >
              {t('移除', 'Remove')}
            </button>
          </div>
        </div>
      ))}
      {editing && (
        <Modal wide title={t('编辑文章', 'Edit post')} close={() => set('')}>
          <form
            className="stack"
            onSubmit={(e) => run('post.publish', { ...values(e), id: post?.id }, () => set(''))}
          >
            <label>
              {t('标题', 'Title')}
              <input name="title" defaultValue={post?.title} maxLength={200} required />
            </label>
            <label>
              {t('文章路径', 'Slug')}
              <input name="slug" placeholder="new-release" defaultValue={post?.slug} required maxLength={120} />
            </label>
            <label>
              {t('正文', 'Body')}
              <textarea name="body" rows={9} defaultValue={post?.body} required maxLength={50000} />
            </label>
            <Send>{t('发布', 'Publish')}</Send>
          </form>
        </Modal>
      )}
    </>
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
          {who(o.userId)} · {o.planId} · {money(o.amount)} <Status value={o.status} />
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
