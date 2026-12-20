import { emailOf, grantRole, issueSession, signup } from './auth.ts'
import { check, oauthNames, cookie, cookieValue, object, secret, sha, type Settings } from './model.ts'
import type { RelationalDb } from './storage.ts'

import { clearIntake, intake } from './acquisition.ts'

function configs(env: Settings) {
  const names = oauthNames(env)
  return [
    { id: 'google', client: env.GOOGLE_CLIENT_ID, key: env.GOOGLE_CLIENT_SECRET,
      scope: 'openid email profile', authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
      token: 'https://oauth2.googleapis.com/token', profile: 'https://openidconnect.googleapis.com/v1/userinfo' },
    { id: 'github', client: env.GITHUB_CLIENT_ID, key: env.GITHUB_CLIENT_SECRET,
      scope: 'user:email', authorize: 'https://github.com/login/oauth/authorize',
      token: 'https://github.com/login/oauth/access_token', profile: 'https://api.github.com/user' },
  ].filter(c => names.includes(c.id))
}

async function request(url: string, auth?: string, body?: URLSearchParams) {
  const response = await fetch(url, {
    headers: { accept: 'application/json', 'user-agent': 'TenonBox/0.1', ...(auth && { authorization: 'Bearer ' + auth }) },
    signal: AbortSignal.timeout(10000), redirect: 'error', method: body ? 'POST' : 'GET', body,
  })
  check(response.ok, '登录服务暂时不可用', 502)
  return response.json() as Promise<unknown>
}

export async function oauth(store: RelationalDb, env: Settings, req: Request) {
  const url = new URL(req.url)
  const match = /^\/api\/auth\/oauth\/(google|github)(\/callback)?$/.exec(url.pathname)
  const config = configs(env).find(c => c.id === match?.[1])
  check(match && config && config.client && config.key && env.APP_URL, '此登录方式未启用', 404)
  const redirectUri = new URL('/api/auth/oauth/' + config.id + '/callback', env.APP_URL).href
  const cookieName = 'tenon_' + config.id
  if (!match[2]) {
    const verifier = secret()
    const challenge = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
    const state = await sha(config.id + ':' + verifier)
    const query = new URLSearchParams({
      response_type: 'code', client_id: config.client, scope: config.scope, state, redirect_uri: redirectUri,
      code_challenge_method: 'S256', code_challenge: btoa(String.fromCharCode(...new Uint8Array(challenge)))
        .replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', ''),
    })
    return new Response(null, { status: 302, headers: {
      location: config.authorize + '?' + query, 'set-cookie': cookie(req, cookieName, verifier, 600),
    } })
  }
  const headers = new Headers({ 'set-cookie': cookie(req, cookieName, '', 0), location: '/login?error=oauth' })
  try {
    const verifier = cookieValue(req, cookieName)
    const code = url.searchParams.get('code')
    check(verifier && code && url.searchParams.get('state') === await sha(config.id + ':' + verifier), '授权请求已失效')
    const token = await request(config.token, undefined, new URLSearchParams({
      client_id: config.client, client_secret: config.key, code, code_verifier: verifier,
      grant_type: 'authorization_code', redirect_uri: redirectUri,
    }))
    check(object(token) && typeof token.access_token === 'string', '登录授权失败')
    const profile = await request(config.profile, token.access_token)
    check(object(profile), '无法读取账户信息')
    let email = profile.email
    if (config.id === 'github') {
      const emails = await request(config.profile + '/emails', token.access_token)
      check(Array.isArray(emails), '无法读取邮箱')
      email = emails.find(v => v.verified === true && v.primary === true)?.email
    } else check(profile.email_verified === true, '请先验证邮箱')
    const address = emailOf(email)
    const display = String(profile.name || profile.login || address.split('@')[0]).trim().slice(0, 60)
    const acquired = await intake(store,req)
    const result = await issueSession(store, req, address, true, acquired.ref, s => {
      const existing = s.users.find(v => v.email === address)
      if (!existing) return signup(s, env, address, display, true, acquired)
      // 不自动合并仅以密码预注册、从未验证过邮箱的账户。
      check(existing.verified, '请先通过邮箱找回密码', 403)
      grantRole(existing, env)
      return existing
    })
    headers.append('set-cookie', result.cookie)
    clearIntake(req,headers)
    headers.set('location', '/')
  } catch { /* 不将外部服务错误或授权码传递给浏览器。 */ }
  return new Response(null, { status: 302, headers })
}
