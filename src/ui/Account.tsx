import { lazy, useEffect, useState } from 'react'
import { enabled } from '../product'
import { Link, useLocation } from '@tanstack/react-router'
import { ArrowRight, Check } from 'lucide-react'
import { useHistoryPage, Empty, Layout, Send, stamp, useUi, values } from './common'

const Support = lazy(() => import('./Support').then(m => ({ default: m.Support }))) // @only support
const Keys = lazy(() => import('./Keys').then(m => ({ default: m.Keys }))) // @only agents
const Rewards = lazy(() => import('./Rewards').then(m => ({ default: m.Rewards }))) // @only affiliate

const unavailableZh = '本站暂未启用账户邮件。已有且未过期的链接仍可使用；如需帮助，请联系站点管理员。'
const unavailableEn = 'Account email is unavailable. Existing valid links still work. Contact the site administrator if you need help.'
const sandboxZh = '沙盒仅提供本地链接，不会发送邮件。'
const sandboxEn = 'Sandbox only provides local links. No email is sent.'

export function Auth() {
  const {
    t,
    state: { oauth, data, accountMail },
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
      {path === '/login' && query.get('error') === 'oauth' && (
        <p role="alert">
          {t('第三方登录未完成。请重试，或用邮箱和密码登录。', 'Third-party sign-in didn’t complete. Try again or log in with your email and password.')}
        </p>
      )}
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
      {(login || register || forgot) && accountMail === 'unavailable' && <p>{t(unavailableZh, unavailableEn)}</p>}
      {(register || forgot) && accountMail === 'sandbox' && <p>{t(sandboxZh, sandboxEn)}</p>}
      {forgot && accountMail === 'unavailable' ? null : message ? (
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
                set(accountMail === 'sandbox'
                  ? t('可用的重置链接会显示在这里。', 'Any available reset link appears here.')
                  : t('已处理请求。符合条件的账户可能会收到重置邮件。', 'Request processed. Eligible accounts may receive a reset email.'))
                preview(accountMail === 'sandbox' ? r.previewUrl || '' : '')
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
          {login && accountMail !== 'unavailable' && (
            <Link className="accent" to="/forgot">
              {t('忘记密码？', 'Forgot password?')}
            </Link>
          )}
          <Send>
            {forgot ? (accountMail === 'sandbox' ? t('预览重置链接', 'Preview reset link') : t('请求重置链接', 'Request reset link')) : title}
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
    state: { user, accountMail },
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
          ) : accountMail === 'unavailable' ? (
            <p>{t(unavailableZh, unavailableEn)}</p>
          ) : (
            <>
              {accountMail === 'sandbox' && <p>{t(sandboxZh, sandboxEn)}</p>}
              <button
                onClick={() =>
                  run('auth/resend', {}, (r) => {
                    setPreviewUrl(r.previewUrl || '')
                    notify(r.mailAccepted === false
                      ? t('本次未能签发验证链接。之前尚未过期的链接仍可使用。', 'No new link was issued. An earlier unexpired link can still be used.')
                      : accountMail === 'sandbox'
                      ? t('已请求本地验证链接', 'Local verification link requested')
                      : t('已请求验证邮件，尚未确认送达', 'Verification requested. Delivery is not confirmed.'))
                  })
                }
              >
                {accountMail === 'sandbox' ? t('生成本地验证链接', 'Generate local verification link') : t('请求验证邮件', 'Request verification email')}
              </button>
              {accountMail === 'sandbox' && previewUrl && <a href={previewUrl}>{t('打开验证链接', 'Open verification link')}</a>}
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
