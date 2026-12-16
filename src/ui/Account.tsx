import { useEffect, useState } from 'react'
import { enabled } from '../product'
import { Link } from '@tanstack/react-router'
import { ArrowRight, Check } from 'lucide-react'
import { historySize } from '../domain/model'
import { Busy, Pager, Retry, useRemote, type Agent, useHistoryPage, Copy, Empty, Layout, Modal, Send, Status, date, stamp, money, useUi, values, type Ticket } from './common'

export function Auth() {
  const {
    t,
    state: { oauth, data },
    path,
    run,
    go,
    setPreviewUrl,
    notify,
  } = useUi()
  const register = path === '/register',
    forgot = path === '/forgot',
    reset = path === '/reset',
    verify = path === '/verify'
  const login = !(register || forgot || reset || verify)
  const title = register
    ? t('创建账户', 'Create account')
    : forgot
      ? t('找回密码', 'Forgot password')
      : reset
        ? t('设置新密码', 'Reset password')
        : verify
          ? t('验证邮箱', 'Verify email')
          : t('登录', 'Log in')
  const [message, set] = useState(''),
    [url, preview] = useState('')
  const query = new URLSearchParams(location.search)
  const ref = query.get('ref') || undefined,
    token = query.get('token')
  return (
    <div className="auth card stack">
      <img src="/tenon.svg" alt="" width="42" />
      <h1>{title}</h1>
      {register && enabled('billing') && data.signupCredits > 0 && (
        <p>
          {t(
            `注册即送 ${data.signupCredits} 积分，有效期 ${data.signupDays} 天。`,
            `Get ${data.signupCredits} credits, valid for ${data.signupDays} days.`,
          )}
        </p>
      )}
      {message ? (
        <>
          <p>{message}</p>
          {url && (
            <a className="button" href={url}>
              {t('预览重置邮件', 'Preview reset link')}
            </a>
          )}
        </>
      ) : (
        <form
          className="stack"
          onSubmit={(e) => {
            const fields = values(e)
            if (verify || reset)
              return void run(verify ? 'auth/verify' : 'auth/reset', { ...fields, token }, () => {
                notify(t('操作成功', 'Done'))
                setPreviewUrl('')
                go(verify ? '/settings' : '/login')
              })
            if (forgot)
              return void run('auth/forgot', fields, (r) => {
                set(t('若该邮箱已注册，你将收到密码重置链接。', 'If registered, you will receive a reset link.'))
                preview(r.previewUrl || '')
              })
            void run(register ? 'auth/register' : 'auth/login', { ...fields, ref }, (r) => {
              setPreviewUrl(r.previewUrl || '')
              const target =
                sessionStorage.getItem('return') ||
                (!register && !login ? '/' : !['/login', '/register'].includes(path) ? path : '/')
              sessionStorage.removeItem('return')
              go(target)
            })
          }}
        >
          {register && (
            <label>
              {t('昵称', 'Name')}
              <input name="name" autoComplete="name" required maxLength={60} />
            </label>
          )}
          {!reset && !verify && (
            <label>
              {t('邮箱', 'Email')}
              <input type="email" name="email" autoComplete="email" required placeholder="name@example.com" />
            </label>
          )}
          {!forgot && !verify && (
            <label>
              {t('密码', 'Password')}
              <input
                type="password"
                name="password"
                autoComplete={login ? 'current-password' : 'new-password'}
                minLength={10}
                maxLength={128}
                placeholder={t('至少 10 个字符', '10 or more characters')}
                required
              />
            </label>
          )}
          {login && (
            <Link className="accent" to="/forgot">
              {t('忘记密码？', 'Forgot password?')}
            </Link>
          )}
          <Send>
            {forgot ? t('发送重置链接', 'Send reset link') : title}
            <ArrowRight />
          </Send>
        </form>
      )}
      {(login || register) &&
        oauth.map((key) => (
          <a key={key} className="button" href={'/api/auth/oauth/' + key}>
            {t('使用 ' + key + ' 登录', 'Continue with ' + key)}
          </a>
        ))}
      {!verify && (
        <Link className="muted" to={login ? '/register' : '/login'}>
          {login ? t('没有账户？免费注册', 'Create a free account') : t('已有账户？登录', 'Back to login')}
        </Link>
      )}
    </div>
  )
}

export function Account() {
  const {
    state: { user },
    run,
    t,
    path,
    previewUrl,
    setPreviewUrl,
    notify,
  } = useUi()
  const u = user!
  if (path === '/support') return <Support />
  if (path === '/keys') return <Keys />
  if (path === '/rewards') return <Rewards />
  if (path === '/inbox') return <Inbox />
  return (
    <Layout title={t('账户设置', 'Account')}>
      <div className="columns">
        <div className="card stack">
          <h2>{u.email}</h2>
          {u.verified ? (
            <span className="accent">
              <Check />
              {t('邮箱已验证', 'Verified')}
            </span>
          ) : (
            <>
              <button
                onClick={() =>
                  run('auth/resend', {}, (r) => {
                    setPreviewUrl(r.previewUrl || '')
                    notify(t('验证邮件已生成', 'Verification requested'))
                  })
                }
              >
                {t('重新发送验证邮件', 'Send verification email')}
              </button>
              {previewUrl && <a href={previewUrl}>{t('打开验证链接', 'Open verification link')}</a>}
            </>
          )}
          <form className="stack" onSubmit={(e) => run('account.update', values(e))}>
            <label>
              {t('昵称', 'Name')}
              <input required maxLength={60} name="name" defaultValue={u.name} />
            </label>
            <Send>{t('保存', 'Save')}</Send>
          </form>
        </div>
        <form
          className="card stack"
          onSubmit={(e) => {
            const form = e.currentTarget
            void run('account.password', values(e), () => {
              form.reset()
              notify(t('密码已更新', 'Password updated'))
            })
          }}
        >
          <label>
            {t('当前密码', 'Current password')}
            <input name="password" type="password" autoComplete="current-password" required />
          </label>
          <label>
            {t('新密码', 'New password')}
            <input
              name="newPassword"
              type="password"
              autoComplete="new-password"
              minLength={10}
              maxLength={128}
              required
            />
          </label>
          <Send>{t('修改密码', 'Update password')}</Send>
        </form>
      </div>
    </Layout>
  )
}

function Support() {
  const { t } = useUi()
  const tickets = useHistoryPage('tickets', t('我的工单', 'My tickets'))
  return (
    <Layout title={t('支持工单', 'Support')}>
      <Tickets tickets={tickets.items} onOpen={tickets.first} />
      {tickets.pager}
    </Layout>
  )
}

function Inbox() {
  const { run, t } = useUi()
  const notes = useHistoryPage('notifications', t('通知', 'Inbox'))
  const timeline = useHistoryPage('timeline', t('操作记录', 'Activity'))
  return (
    <Layout
      title={t('通知', 'Inbox')}
      action={<button onClick={() => run('notification.read')}>{t('全部已读', 'Mark all read')}</button>}
    >
      {notes.items.map((n) => (
        <article className="card" key={n.id}>
          <b>{!n.read && '● '}{n.title}</b>
          <p>{n.body}</p>
          <small>{stamp(n.createdAt)}</small>
        </article>
      ))}
      {!notes.items.length && !notes.loading && <Empty />}
      {notes.pager}
      <h2>{t('操作记录', 'Activity')}</h2>
      <div className="card list">
        {timeline.items.map(event => (
          <div className="row" key={event.id}>
            <span>{event.body}</span><small>{stamp(event.createdAt)}</small>
          </div>
        ))}
      </div>
      {timeline.pager}
    </Layout>
  )
}

function Keys() {
  const {
    state,
    t,
    run,
  } = useUi()
  const [page, turn] = useState(0)
  const [status, filter] = useState('')
  const result = useRemote<{ items: Agent[]; total: number }>('actions/my.agents',
    { status: status || undefined, limit: historySize, offset: page * historySize }, state)
  const agents = result.value?.items
  useEffect(() => {
    if (page && agents && !agents.length) turn(page - 1)
  }, [agents, page])
  const [ops, set] = useState<{ name: string; approval?: boolean }[]>([]),
    [token, reveal] = useState('')
  useEffect(() => {
    void fetch('/api/operations')
      .then((r) => r.json())
      .then(set)
      .catch(() => set([]))
  }, [])
  return (
    <Layout title={t('访问令牌', 'API keys')}>
      <form
        className="card stack"
        onSubmit={(e) => {
          const form = e.currentTarget,
            { name, days } = values(e)
          const scopes = new FormData(form).getAll('scope')
          void run('agent.create', { name, scopes, expiresInDays: +days }, (r) => {
            form.reset()
            filter('')
            turn(0)
            reveal(r.token!)
          })
        }}
      >
        <label>
          {t('令牌名称', 'Token name')}
          <input name="name" required />
        </label>
        <label>
          {t('有效期（天）', 'Valid for (days)')}
          <input name="days" type="number" min="1" max="365" required defaultValue="90" />
        </label>
        <small>
          {t('选择授权范围。带 * 的操作需要人工审批。', 'Select scopes. An asterisk indicates manual approval.')}
        </small>
        <div className="scope">
          {ops.map((op) => (
            <label key={op.name}>
              <input type="checkbox" value={op.name} name="scope" />
              {op.name}
              {op.approval ? ' *' : ''}
            </label>
          ))}
        </div>
        <Send disabled={!ops.length}>{t('创建令牌', 'Create key')}</Send>
      </form>
      <div className="row">
        <h2>{t('我的令牌', 'My keys')}</h2>
        <select aria-label={t('令牌状态', 'Key status')} value={status} onChange={e => {
          filter(e.target.value)
          turn(0)
        }}>
          <option value="">{t('全部状态', 'All statuses')}</option>
          <option value="active">{t('生效中', 'Active')}</option>
          <option value="revoked">{t('已撤销', 'Revoked')}</option>
          <option value="expired">{t('已过期', 'Expired')}</option>
        </select>
      </div>
      {result.error ? <Retry {...result} /> : !agents ? <Busy /> : !agents.length && <Empty />}
      {agents?.map((agent) => (
        <div className="card" key={agent.id}>
          <div className="row">
            <b>{agent.name}</b>
            {agent.revokedAt ? (
              <small>{t('已撤销', 'Revoked')}</small>
            ) : (
              <button
                onClick={() =>
                  confirm(t('确定撤销令牌？', 'Revoke this key?')) && run('agent.revoke', { id: agent.id })
                }
              >
                {t('撤销', 'Revoke')}
              </button>
            )}
          </div>
          {agent.expiresAt && (
            <small>
              {agent.expiresAt <= Date.now() ? t('已过期', 'Expired') : t('有效期至', 'Expires')} {stamp(agent.expiresAt)}
            </small>
          )}
          <small>{agent.scopes.join(' · ')}</small>
        </div>
      ))}
      <Pager label={t('访问令牌', 'API keys')} page={page} turn={turn}
        more={(page + 1) * historySize < (result.value?.total ?? 0)} loading={!agents && !result.error} />
      {token && (
        <Modal title={t('令牌仅显示一次', 'Shown only once')} close={() => reveal('')}>
          <code>{token}</code>
          <Copy value={token} />
        </Modal>
      )}
    </Layout>
  )
}

function Rewards() {
  const {
    t,
    state: {
      data: { referralCode, affiliate: a },
    },
    run,
  } = useUi()
  const withdrawals = useHistoryPage('withdrawals', t('提现记录', 'Payout history'))
  const { mode, basisPoints, firstN, minimum, freezeDays } = a.policy
  const eligible =
    mode === 'all'
      ? t('全部美元订单', 'all USD orders')
      : mode === 'first'
        ? t('首笔美元订单', 'the first USD order')
        : t('前 ' + firstN + ' 笔美元订单', 'the first ' + firstN + ' USD orders')
  const invite = location.origin + '/register?ref=' + encodeURIComponent(referralCode)
  return (
    <Layout title={t('邀请奖励', 'Referrals')}>
      <div className="card stack">
        <h2>
          {t('邀请好友，获得 ' + basisPoints / 100 + '% 佣金', 'Earn ' + basisPoints / 100 + '% on referrals')}
        </h2>
        <p>
          {t(
            '适用于每位受邀用户的' +
              eligible +
              '。冻结期 ' +
              freezeDays +
              ' 天，满 ' +
              money(minimum) +
              ' 可提现。',
            'Applies to ' +
              eligible +
              ' per referral. Funds are held for ' +
              freezeDays +
              ' days. Minimum payout ' +
              money(minimum) +
              '.',
          )}
        </p>
        <div className="row">
          <code>{invite}</code>
          <Copy value={invite} />
        </div>
        <div className="row">
          <span>
            {t('已邀请', 'Invited')} {a.invited}
          </span>
          <span>
            {t('可提现', 'Available')} {money(a.available)}
          </span>
          <span>
            {t('冻结中', 'On hold')} {money(a.frozen)}
          </span>
          <span>
            {t('处理中', 'Pending')} {money(a.pending)}
          </span>
          <span>
            {t('已提现', 'Paid')} {money(a.paid)}
          </span>
        </div>
      </div>
      <form
        className="card stack"
        onSubmit={(e) => {
          const { account, amount } = values(e)
          void run('affiliate.withdraw', { account, amount: Math.round(+amount * 100) }, withdrawals.first)
        }}
      >
        <label>
          {t('收款账户', 'Payout account')}
          <input name="account" required />
        </label>
        <label>
          {t('金额（美元）', 'Amount (USD)')}
          <input type="number" name="amount" min={minimum / 100} max={a.available / 100} step=".01" required />
        </label>
        <Send disabled={a.available < minimum}>{t('申请提现', 'Request payout')}</Send>
      </form>
      {!!withdrawals.items.length && <h2>{t('提现记录', 'Payout history')}</h2>}
      {withdrawals.items.map((w) => (
        <div className="card row" key={w.id}>
          {date(w.createdAt)} {money(w.amount)} <Status value={w.status} />
        </div>
      ))}
      {withdrawals.pager}
    </Layout>
  )
}

export function Tickets({
  tickets,
  onOpen,
  admin = false,
  delegated = false,
}: {
  tickets: Ticket[]
  onOpen?: () => void
  admin?: boolean
  delegated?: boolean
}) {
  const { state, run, t, notify } = useUi()
  const canReply = !delegated || state.permissions?.includes('ticket.respond')
  const canClose = !delegated || state.permissions?.includes('ticket.resolve')
  return (
    <>
      {!admin && (
        <form
          className="card stack"
          onSubmit={(e) => {
            const form = e.currentTarget
            void run('ticket.open', values(e), () => {
              form.reset()
              onOpen?.()
              notify(t('工单已提交', 'Ticket opened'))
            })
          }}
        >
          <label>
            {t('主题', 'Subject')}
            <input
              name="subject"
              maxLength={200}
              placeholder={t('简要说明遇到的问题', 'Briefly describe the issue')}
              required
            />
          </label>
          <label>
            {t('问题描述', 'Message')}
            <textarea
              name="body"
              rows={5}
              maxLength={4000}
              placeholder={t(
                '可附上订单编号、操作步骤和错误提示。请勿提供密码或令牌。',
                'Include the order ID, steps and any errors. Leave out passwords and tokens.',
              )}
              required
            />
          </label>
          <Send>{t('提交工单', 'Open ticket')}</Send>
        </form>
      )}
      {!admin && tickets.length > 0 && <h2>{t('我的工单', 'My tickets')}</h2>}
      {tickets.map(({ subject, status, messages, id, userId, email }) => (
        <details className="card" key={id}>
          <summary>
            {subject} <Status value={status} /> {delegated && <small>{id}</small>}{' '}
            {admin && email}
          </summary>
          <div className="stack">
            {messages.map((m, i) => (
              <article key={i} className={m.userId === userId ? 'request' : 'reply'}>
                <small>
                  {m.userId === userId ? t('用户', 'User') : t('客服', 'Support')} · {stamp(m.createdAt)}
                </small>
                <div className="prose">{m.body}</div>
              </article>
            ))}
            {status === 'open' && (canReply || canClose) && (
              <form
                className="stack"
                onSubmit={(e) => {
                  const form = e.currentTarget
                  if (canReply)
                    void run(delegated ? 'ticket.respond' : 'ticket.reply', { ...values(e), id }, () =>
                      form.reset(),
                    )
                }}
              >
                {canReply && (
                  <textarea
                    name="body"
                    maxLength={4000}
                    placeholder={t('回复此工单…', 'Reply to this ticket…')}
                    aria-label={t('回复内容', 'Reply')}
                    required
                  />
                )}
                <div className="group">
                  <>{canReply && <Send>{t('回复', 'Reply')}</Send>}</>
                  {canClose && (
                    <button
                      type="button"
                      onClick={() => run(delegated ? 'ticket.resolve' : 'ticket.close', { id })}
                    >
                      {t('关闭工单', 'Close ticket')}
                    </button>
                  )}
                </div>
              </form>
            )}
          </div>
        </details>
      ))}
      {admin && !tickets.length && <Empty />}
    </>
  )
}
