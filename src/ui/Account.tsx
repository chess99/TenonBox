import { lazy, useEffect, useState } from 'react'
import { enabled } from '../product'
import { Link, useLocation } from '@tanstack/react-router'
import { ArrowRight, Check } from 'lucide-react'
import { useHistoryPage, Empty, Layout, Send, stamp, useUi, values } from './common'

const Support = lazy(() => import('./Support').then(m => ({ default: m.Support }))) // @only support
const Keys = lazy(() => import('./Keys').then(m => ({ default: m.Keys }))) // @only agents
const Rewards = lazy(() => import('./Rewards').then(m => ({ default: m.Rewards }))) // @only affiliate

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
  const query = new URLSearchParams(useLocation({ select: l => l.searchStr }))
  const ref = query.get('ref') || undefined,
    token = query.get('token')
  return (
    <div className="auth card stack">
      <img src="/tenon.svg" alt="" width="42" />
      <h1>{title}</h1>
      {/* @module billing */}
      {register && enabled('billing') && data.signupCredits > 0 && (
        <p>
          {t(
            `注册即送 ${data.signupCredits} 积分，有效期 ${data.signupDays} 天。`,
            `Get ${data.signupCredits} credits, valid for ${data.signupDays} days.`,
          )}
        </p>
      )}
      {/* @end */}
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
  if (path === '/support') return <Support /> // @only support
  if (path === '/keys') return <Keys /> // @only agents
  if (path === '/rewards') return <Rewards /> // @only affiliate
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
