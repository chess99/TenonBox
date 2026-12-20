import { read, write } from './db/select.ts'
import { sql } from 'drizzle-orm'
import { enabled, product } from '../product.ts'
import { check, context, cookie, cookieValue, day, hex, nameOf, record, run, sandbox, secret, sha, throttle, type Input, type Settings, type SelectedRecords } from './model.ts'
import type { RelationalDb } from './storage.ts'
import { accountMail } from './account-mail.ts'
import type { User } from '../domain/index.ts'

import { clearIntake, intake, type Intake } from './acquisition.ts'

export function emailOf(value: unknown) {
  check(typeof value === 'string' && value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim()), '请填写有效邮箱')
  return value.trim().toLowerCase()
}

// Workers 限制单次 PBKDF2 调用最多 100000 轮。两种运行时采用相同的六段串联派生。
export async function derive(password: string, salt: string) {
  const encode = new TextEncoder()
  let bytes = encode.encode(password)
  for (let i = 0; i < 6; i++) {
    const key = await crypto.subtle.importKey('raw', bytes, 'PBKDF2', false, ['deriveBits'])
    bytes = new Uint8Array(await crypto.subtle.deriveBits({
      name: 'PBKDF2', hash: 'SHA-256', iterations: 100000, salt: encode.encode(salt + ':' + i),
    }, key, 256))
  }
  return 'v1$' + salt + '$' + hex(bytes.buffer)
}
export async function newPassword(value: unknown) {
  check(typeof value === 'string' && value.length >= 10 && value.length <= 128, '密码长度应为 10 至 128 个字符')
  return derive(value, secret())
}
export async function verifyPassword(value: unknown, encoded?: string) {
  check(typeof value === 'string' && value.length <= 128, '邮箱或密码错误', 401)
  const result = await derive(value, encoded?.split('$')[1] || secret())
  let diff = encoded ? 0 : 1
  for (let i = 0; i < result.length; i++) diff |= result.charCodeAt(i) ^ (encoded?.charCodeAt(i) || 0)
  check(diff === 0, '邮箱或密码错误', 401)
}
export function sessionUser(s: SelectedRecords, digest: string) {
  const session = s.sessions.find(v => v.digest === digest && v.expiresAt > Date.now())
  if (session && s.disabled[session.userId]) return null
  return s.users.find(v => v.id === session?.userId) ?? null
}

export async function sessionDigest(req: Request) {
  return sha(cookieValue(req, 'tenon_session') ?? '')
}
export function grantRole(user: User, env: Settings) {
  if (user.verified && user.email === env.ADMIN_EMAIL?.trim().toLowerCase()) user.role = 'admin'
}
export function signup(s: SelectedRecords, env: Settings, email: string, name: string, verified: boolean, acquired: Intake = {}) {
  check(!s.users.some(v => v.email === email), '邮箱已注册', 409)
  const user: User = {
    id: crypto.randomUUID(), name, email, createdAt: Date.now(), verified,
    role: sandbox(env) && !s.ownerId ? 'admin' : 'user',
  }
  grantRole(user, env)
  s.users.push(user)
  const ref = !acquired.refUntil || acquired.refUntil > user.createdAt ? acquired.ref : undefined
  run(s, context(s, env, user), 'system.signup', { ref: enabled('affiliate') ? ref : undefined })
  if (acquired.origin && acquired.originUntil && acquired.originUntil > user.createdAt)
    s.signupOrigin = { ...acquired.origin, id:user.id, createdAt:user.createdAt }
  record(s, user.id, 'auth.register')
  s.domain.events.push({ eventType: 'auth.register', userId: user.id, aggregateId: user.id, occurredAt: user.createdAt })
  return user
}
export async function issueSession(store: RelationalDb, req: Request, email: string, signupAllowed: boolean, ref: unknown, select: (s: SelectedRecords) => User) {
  const token = secret()
  const digest = await sha(token)
  const user = await write(store, q => q.account(email, signupAllowed, true, ref), s => {
    const user = select(s)
    check(!s.disabled[user.id], '账户已停用', 403)
    s.sessions.unshift({ userId: user.id, digest, expiresAt: Date.now() + day * 14 })
    let n = 0
    s.sessions = s.sessions.filter(v => v.userId !== user.id || ++n <= 10)
    record(s, user.id, 'auth.login')
    return user
  }, { workspaces: [] })
  return { user, cookie: cookie(req, 'tenon_session', token, 14 * day / 1000) }
}

async function deliver(store: RelationalDb, env: Settings, purpose: 'reset' | 'verify', user: User, password?: string) {
  const mail = accountMail(env)
  if (mail.mode === 'unavailable') return {}
  const token = secret()
  const digest = await sha(token)
  const staged = await sha(secret())
  const expiresAt = Date.now() + 30 * 60_000
  const load = async (q: import('./db/select.ts').Selection) => {
    await q.users(sql`WHERE id=${user.id}`, true)
    q.s.codes = await q.repo.list('verificationCodes', sql`WHERE user_id=${user.id} AND purpose=${purpose}`)
  }
  // 先占位，原始链接不能消费占位摘要。成功消费旧链接会在同一事务中删除占位。
  const prior = await write(store, load, s => {
    check(!s.disabled[user.id], '账户已停用', 403)
    check(password === s.passwords[user.id] && (purpose !== 'verify' || !s.users[0]?.verified), '账户信息已变化，请重试', 409)
    s.codes = s.codes.filter(v => v.expiresAt > Date.now())
    const prior = s.codes.map(v => v.digest)
    if (mail.mode === 'sandbox') s.codes = []
    s.codes.push({ purpose, digest: mail.mode === 'sandbox' ? digest : staged, userId: user.id, expiresAt })
    return prior
  }, { workspaces: [] })
  const path = '/' + purpose + '?token=' + token
  if (mail.mode === 'sandbox') return { previewUrl: path }
  let accepted = false
  const subject = purpose === 'reset' ? '重置 ' + product.brand + ' 密码' : '验证 ' + product.brand + ' 邮箱'
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8000),
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + mail.key },
      body: JSON.stringify({ from: mail.from, to: [user.email], subject,
        text: subject + '，请在 30 分钟内打开链接。若非本人操作，请忽略此邮件。\n' + new URL(path, mail.origin) }),
    })
    accepted = res.ok
    if (!accepted) console.error('邮件服务响应异常', res.status)
  } catch { console.error('邮件服务不可用') }
  const active = await write(store, load, s => {
    const pending = s.codes.find(v => v.digest === staged)
    if (!pending) return false
    s.codes = s.codes.filter(v => v.digest !== staged)
    if (!accepted || pending.expiresAt <= Date.now() || s.disabled[user.id] || password !== s.passwords[user.id] ||
        (purpose === 'verify' && s.users[0]?.verified)) return false
    // 只替换签发时已存在的链接；绝不覆盖稍后开始的邮件请求。
    s.codes = s.codes.filter(v => !prior.includes(v.digest))
    s.codes.push({ purpose, digest, userId: user.id, expiresAt })
    return true
  }, { workspaces: [] })
  if (purpose === 'verify' && !active) return { mailAccepted: false }
  return {}
}

export async function auth(store: RelationalDb, env: Settings, req: Request, name: string, input: Input) {
  const session = await sessionDigest(req)
  if (name === 'register' || name === 'login' || name === 'forgot') {
    const email = emailOf(input.email)
    await throttle(store, 'email:' + name + ':' + email, name === 'forgot' ? 4 : 12, 600_000)
    const s = await read(store, q => q.account(email), { workspaces: [] })
    const account = s.users.find(v => v.email === email)
    if (name === 'forgot') {
      let preview = {}
      if (account && !s.disabled[account.id]) {
        try { preview = await deliver(store, env, 'reset', account, s.passwords[account.id]) }
        catch { console.error('无法签发密码重置链接') }
      }
      return Response.json({ ok: true, ...preview })
    }
    const signupHash = name === 'register' ? await newPassword(input.password) : undefined
    if (!signupHash) await verifyPassword(input.password, account && s.passwords[account.id])
    const acquired = signupHash ? await intake(store,req,input.ref) : {}
    const result = await issueSession(store, req, email, !!signupHash, acquired.ref, draft => {
      if (signupHash) {
        const user = signup(draft, env, email, nameOf(input.name), false, acquired)
        draft.passwords[user.id] = signupHash
        return user
      }
      check(account && draft.passwords[account.id] === s.passwords[account.id], '登录信息已变化', 401)
      return draft.users.find(v => v.id === account.id)!
    })
    const preview = signupHash ? await deliver(store, env, 'verify', result.user, signupHash) : {}
    const headers=new Headers({'set-cookie':result.cookie})
    clearIntake(req,headers)
    return Response.json({ user: result.user, ...preview }, {headers})
  }
  if (name === 'logout') {
    await write(store, q => q.identity({ session }), s => {
      const user = sessionUser(s, session)
      if (user) record(s, user.id, 'auth.logout')
      s.sessions = s.sessions.filter(v => v.digest !== session)
    }, { workspaces: [] })
    return Response.json({ ok: true }, { headers: { 'set-cookie': cookie(req, 'tenon_session', '', 0) } })
  }
  if (name === 'resend') {
    const s = await read(store, q => q.identity({ session }, true), { workspaces: [] })
    const user = sessionUser(s, session)
    check(user, '请先登录', 401)
    check(!user.verified, '邮箱已验证')
    await throttle(store, 'resend:' + user.id, 4, 600_000)
    return Response.json({ ok: true, ...await deliver(store, env, 'verify', user, s.passwords[user.id]) })
  }
  check(name === 'reset' || name === 'verify', '接口不存在', 404)
  check(typeof input.token === 'string', '缺少令牌')
  const digest = await sha(input.token)
  const password = name === 'reset' ? await newPassword(input.password) : undefined
  await write(store, async q => {
    const [link] = await q.owned<{ userId: string }>('verificationCodes',
      sql`WHERE digest=${digest} AND purpose=${name} AND expires_at>${q.now}`)
    if (link) {
      const id = link.userId
      await q.users(sql`WHERE id=${id}`, true)
      await q.security(id)
    }
  }, s => {
    const code = s.codes.find(v => v.digest === digest && v.purpose === name && v.expiresAt > Date.now() && !s.disabled[v.userId])
    check(code, '链接无效或已过期')
    const user = s.users.find(v => v.id === code.userId)!
    if (password) {
      s.passwords[user.id] = password
      s.sessions = s.sessions.filter(v => v.userId !== user.id)
      for (const agent of s.agents) if (agent.userId === user.id) agent.revokedAt ??= Date.now()
    } else if (user.email === env.ADMIN_EMAIL?.trim().toLowerCase()) {
      check(sessionUser(s, session)?.id === user.id, '请先登录管理员账户或重置密码', 403)
    }
    s.codes = s.codes.filter(v => v.userId !== user.id)
    user.verified = true
    grantRole(user, env)
    record(s, user.id, 'auth.' + name)
  }, { workspaces: [] })
  return Response.json({ ok: true })
}
