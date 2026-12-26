import { localD1 } from '../../../../tests/local-d1.ts'
import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { createHash, randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { encode as jpeg } from 'jpeg-js'
import { createApi, type Settings } from '../../../platform/api.ts'
import { openD1 } from '../../../platform/db/runtime.ts'
import type { D1Database } from '@cloudflare/workers-types'
import { sqliteStore } from '../../../platform/local.ts'
import { requestSettings } from '../../../platform/settings.ts'
import { snapshot } from '../../../platform/backup.ts'
import type { Service } from './connect.ts'

const site = 'https://www.example.org',
  route = '/api/admin/cloudflare'
const password = randomUUID(),
  owner = 'owner@example.org'
const accountId = 'a'.repeat(32),
  zoneId = 'b'.repeat(32),
  otherId = 'c'.repeat(32)
const dashboard = 'https://dash.cloudflare.com/oauth2/'
const account = '/client/v4/accounts/' + accountId
const broker = 'https://broker.example.net'
const sender = 'Studio <noreply@example.org>'
const email = { account_id: accountId, sender_email: sender, api_token: 'synthetic-service-id' }
const bucket = {
  access_key: 'synthetic-r2-access',
  secret_key: randomUUID(),
  endpoint: 'https://' + accountId + '.r2.cloudflarestorage.com',
  bucket_name: 'results',
  upload_path: 'media/studio',
  domain: 'https://media.example.org',
}

async function json(request: Promise<Response>, status = 200) {
  const res = await request
  const data = await res.json()
  assert.equal(res.status, status, JSON.stringify(data))
  return data
}

// 真实的本机数据库、鉴权、配置密文、路由和业务请求，仅模拟第三方 API。
async function fixture(t: TestContext, overrides: Settings = {}, d1?: D1Database) {
  const env = {
    APP_URL: site,
    BETTER_AUTH_SECRET: randomUUID() + randomUUID(),
    ADMIN_EMAIL: owner,
    TENON_SETTINGS_ENABLED: 'true',
    TENON_CLOUDFLARE_ADMIN: 'true',
    TENON_SETTINGS_KEY: (randomUUID() + randomUUID()).replaceAll('-', ''),
    CLOUDFLARE_OAUTH_CLIENT_ID: 'synthetic-client',
    CLOUDFLARE_OAUTH_CLIENT_SECRET: randomUUID(),
    EMAIL_OTP_ENABLED: 'true',
    EMAIL_REPLY_TO: 'help@example.org',
    ...overrides,
  }
  const db = d1 ? await openD1(d1, 'production') : await sqliteStore(':memory:', 'production', 'migrate')
  if (db.kind === 'sqlite') t.after(() => db.close())
  const api = createApi(db, env)
  let session = ''
  function call(path: string, data?: object, extra: Record<string, string> = {}, handle = api) {
    return handle(
      new Request(site + path, {
        method: data ? 'POST' : 'GET',
        headers: {
          origin: site,
          cookie: session,
          'content-type': 'application/json',
          'idempotency-key': randomUUID(),
          ...extra,
        },
        body: data && JSON.stringify(data),
      }),
    )
  }
  const sessionOf = (r: Response) =>
    r.headers
      .getSetCookie()
      .find((v) => v.includes('better-auth.session_token='))!
      .split(';')[0]
  async function register(name: string, admin: boolean) {
    const res = await call('/api/auth/register', { name, email: name + '@example.org', password }, { cookie: '' })
    assert.equal(res.status, 200, await res.clone().text())
    const { user } = await res.json()
    await db.atomic([
      { query: sql`UPDATE users SET verified=1,verified_at=created_at,role=${admin ? 'admin' : 'user'} WHERE id=${user.id}`, expected: 1 },
    ])
    return sessionOf(res)
  }
  session = await register('owner', true)
  const submit = (service: Service, action: string, fields: object = {}, headers: Record<string, string> = {}) =>
    call(route, { service, action, ...fields }, headers)
  const summary = () => json(call(route))
  const start = async (service: Service, version?: string) => {
    const res = await submit(service, 'start', { password, version }, { 'x-tenon-language': 'en' })
    assert.equal(res.status, 200, await res.clone().text())
    assert.equal(res.headers.get('cache-control'), 'no-store')
    const guard = res.headers.get('set-cookie')!
    for (const rule of ['Secure', 'HttpOnly', 'SameSite=Lax', 'Path=/']) assert.ok(guard.includes(rule))
    const url = new URL((await res.json()).url)
    const callback = route + '-' + service + '/callback'
    assert.equal(url.searchParams.get('redirect_uri'), site + callback)
    const state = url.searchParams.get('state')!
    const code = randomUUID()
    const cookie = session + '; ' + guard.split(';')[0]
    const complete = async (params = 'state=' + state + '&code=' + code, headers: Record<string, string> = {}) => {
      const result = await call(callback + '?' + params, undefined, { cookie, ...headers })
      assert.equal(result.status, 303, await result.clone().text())
      assert.equal(result.headers.get('referrer-policy'), 'no-referrer')
      const location = new URL(result.headers.get('location')!, site)
      assert.equal(location.origin, site)
      assert.ok(!location.href.includes(code))
      return location
    }
    return { state, url, code, cookie, complete }
  }
  const s3 = new Map<string, ArrayBuffer>()
  const objects = new Map<string, Uint8Array<ArrayBuffer>>()
  const mail: { to: string; subject: string; text: string; from: object }[] = []
  const tokens: URLSearchParams[] = [],
    revoked: string[] = []
  const calls: string[] = []
  const buckets = new Set(['files', 'published'])
  const remote = { published: false, failDelete: false, failRefresh: false, refreshCount: 0, exchanges: 0 }
  const ok = (result: unknown) => Response.json({ success: true, result })
  const credential = (n: number) => 'synthetic-access-' + n
  const refresh = (n: number) => 'synthetic-refresh-' + n
  t.mock.method(globalThis, 'fetch', async (input: string | Request, init: RequestInit) => {
    assert.equal(init.redirect, 'error')
    if (input instanceof Request) {
      assert.ok(input.url.startsWith(bucket.endpoint + '/results/media/studio/'))
      assert.ok(input.headers.get('authorization')?.includes('Credential=' + bucket.access_key + '/'))
      calls.push('S3 ' + input.method)
      if (input.method === 'PUT') s3.set(input.url, await input.arrayBuffer())
      if (input.method === 'GET') return new Response(s3.get(input.url))
      if (input.method === 'DELETE') s3.delete(input.url)
      return new Response(null, { status: 204 })
    }
    const url = new URL(input)
    const auth = new Headers(init.headers).get('authorization')
    calls.push(init.method + ' ' + url.pathname)
    if (url.href === dashboard + 'token' || url.href === dashboard + 'revoke') {
      const form = init.body as URLSearchParams
      if (env.CLOUDFLARE_OAUTH_CLIENT_SECRET)
        assert.equal(auth, 'Basic ' + btoa(env.CLOUDFLARE_OAUTH_CLIENT_ID + ':' + env.CLOUDFLARE_OAUTH_CLIENT_SECRET))
      else assert.equal(form.get('client_id'), env.CLOUDFLARE_OAUTH_CLIENT_ID)
      if (url.pathname.endsWith('/revoke')) {
        revoked.push(form.get('token')!)
        return new Response(null, { status: 200 })
      }
      tokens.push(form)
      if (form.get('grant_type') === 'refresh_token') {
        assert.equal(form.get('refresh_token'), refresh(remote.refreshCount))
        remote.refreshCount++
        if (remote.failRefresh) return Response.json({ error: 'revoked' }, { status: 401 })
      }
      return Response.json({
        access_token: credential(remote.refreshCount),
        refresh_token: refresh(remote.refreshCount),
        expires_in: 300,
        token_type: 'Bearer',
      })
    }
    if (url.href === broker + '/api/connect/cloudflare/exchange') {
      const payload = JSON.parse(String(init.body))
      remote.exchanges++
      assert.deepEqual(Object.keys(payload).sort(), ['code', 'redirect_uri'])
      return Response.json(payload.redirect_uri === site + route + '-r2/callback' ? bucket : email)
    }
    assert.equal(url.origin, 'https://api.cloudflare.com')
    assert.ok(auth === 'Bearer ' + credential(remote.refreshCount) || auth === 'Bearer ' + email.api_token)
    if (url.pathname === '/client/v4/accounts') return ok([{ id: accountId, name: 'Primary' }])
    if (url.pathname === '/client/v4/zones')
      return ok([{ id: zoneId, name: 'example.org', status: 'active', account: { id: accountId } }])
    if (url.pathname === '/client/v4/zones/' + zoneId + '/email/sending/subdomains')
      return ok([
        { name: 'example.org', enabled: true },
        { name: 'outside.example.net', enabled: true },
      ])
    if (url.pathname === account + '/email/sending/send') {
      const message = JSON.parse(String(init.body))
      assert.equal(message.reply_to, env.EMAIL_REPLY_TO)
      mail.push(message)
      return ok({ queued: [message.to], message_id: 'fixture' })
    }
    const base = account + '/r2/buckets'
    if (url.pathname === base) {
      if (init.method === 'GET') return ok({ buckets: [...buckets].map((name) => ({ name })) })
      const { name } = JSON.parse(String(init.body))
      assert.ok(!buckets.has(name))
      buckets.add(name)
      return ok({ name })
    }
    if (url.pathname.endsWith('/domains/managed')) return ok({ enabled: false })
    if (url.pathname.endsWith('/domains/custom'))
      return ok({
        domains: [{ domain: 'files.example.org', enabled: remote.published || url.pathname.includes('/published/') }],
      })
    const key = decodeURIComponent(url.pathname.split('/objects/')[1])
    assert.ok(url.pathname.startsWith(base + '/') && key.startsWith('uploads/'))
    if (init.method === 'PUT') objects.set(key, init.body as Uint8Array<ArrayBuffer>)
    if (init.method === 'GET')
      return objects.has(key) ? new Response(objects.get(key)) : new Response(null, { status: 404 })
    if (init.method === 'DELETE') {
      if (remote.failDelete) return new Response(null, { status: 403 })
      objects.delete(key)
    }
    return ok({ key })
  })
  return {
    db,
    env,
    session,
    register,
    call,
    summary,
    start,
    submit,
    mail,
    remote,
    calls,
    tokens,
    revoked,
    refresh,
    objects,
    s3,
  }
}

test('默认不开启授权面板，所有者仍可使用常规设置和环境提供的发信配置', async t => {
  const { db, env, call, submit, calls } = await fixture(t, {
    TENON_CLOUDFLARE_ADMIN: undefined, RESEND_API_KEY:randomUUID(), EMAIL_FROM:sender,
  })
  const state = await json(call('/api/state'))
  assert.equal(state.admin.settings.cloudflare, false)
  assert.ok(state.admin.settings.fields.length)
  assert.equal((await call(route)).status, 403)
  assert.equal((await call(route + '-r2/callback')).status, 403)
  assert.equal((await submit('email','start',{password})).status, 403)
  assert.equal((await requestSettings(db, env)).EMAIL_FROM, sender)
  assert.deepEqual(calls, [])
})

test('Cloudflare 连接仅允许站点所有者，状态和回调绑定当前登录会话，拒绝改写、跨会话与重放', async (t) => {
  const { db, env, session, register, call, start, submit, tokens } = await fixture(t)
  const admin = await register('operator', true),
    member = await register('member', false)
  for (const cookie of ['', admin, member]) {
    assert.equal((await call(route, undefined, { cookie })).status, 403)
    assert.equal((await submit('email', 'start', { password }, { cookie })).status, 403)
  }
  assert.equal((await submit('email', 'start', { password }, { authorization: 'Bearer fake' })).status, 403)
  assert.equal((await submit('email', 'start', { password }, { origin: 'https://outside.invalid' })).status, 403)
  assert.equal((await submit('email', 'start', { password: 'wrong-password' })).status, 401)
  const locked = createApi(db, { ...env, EMAIL_PROVIDER: 'resend' })
  assert.equal((await call(route, { service: 'email', action: 'start', password }, {}, locked)).status, 403)
  const flow = await start('email')
  const signedIn = await call('/api/auth/login', { email: owner, password }, { cookie: '' })
  assert.equal(signedIn.status, 200)
  const second = signedIn.headers
    .getSetCookie()
    .find((v) => v.includes('better-auth.session_token='))!
    .split(';')[0]
  const guard = '; ' + flow.cookie.split('; ')[1]
  for (const fake of [session, admin + guard, second + guard]) {
    const result = await flow.complete(undefined, { cookie: fake })
    assert.equal(result.searchParams.get('outcome'), 'expired')
  }
  for (const params of ['state=wrong', 'state=' + flow.state + '&state=' + flow.state])
    assert.equal((await flow.complete(params)).searchParams.get('outcome'), 'expired')
  const denied = await flow.complete('state=' + flow.state + '&error=access_denied')
  assert.equal(denied.searchParams.get('outcome'), 'denied')
  assert.equal((await flow.complete()).searchParams.get('outcome'), 'expired')
  const old = await start('email')
  const now = Date.now()
  t.mock.method(Date, 'now', () => now + 11 * 60_000)
  assert.equal((await old.complete()).searchParams.get('outcome'), 'expired')
  assert.equal(tokens.length, 0)
})

test('OAuth 邮件接入核对 PKCE 和发件域，自动刷新后验证码可登录，测试只发给本人并且不可重放', async (t) => {
  const { db, env, call, start, summary, submit, mail, tokens, revoked, remote, refresh } = await fixture(t)
  const flow = await start('email')
  assert.equal(flow.url.origin + flow.url.pathname, dashboard + 'auth')
  assert.equal(flow.url.searchParams.get('code_challenge_method'), 'S256')
  assert.ok(!flow.url.href.includes(env.CLOUDFLARE_OAUTH_CLIENT_SECRET!))
  assert.match(flow.url.searchParams.get('scope')!, /offline_access/)
  const result = await flow.complete()
  assert.equal(result.pathname, '/admin/settings')
  assert.equal(result.searchParams.get('outcome'), 'select')
  assert.equal((await flow.complete()).searchParams.get('outcome'), 'expired')
  assert.equal(tokens.length, 1)
  assert.equal(tokens[0].get('code'), flow.code)
  const proof = createHash('sha256').update(tokens[0].get('code_verifier')!).digest('base64url')
  assert.equal(proof, flow.url.searchParams.get('code_challenge'))
  assert.equal((await summary()).email.pending, true)
  assert.ok(!JSON.stringify(await snapshot(db)).includes('pending:email'))
  const fields = { accountId, zoneId, sender_email: sender }
  assert.deepEqual((await json(submit('email', 'options', { accountId, zoneId }))).senders, ['example.org'])
  for (const invalid of [{ accountId: otherId }, { zoneId: otherId }, { sender_email: 'test@outside.example.net' }])
    assert.equal((await submit('email', 'finish', { ...fields, ...invalid })).status, 400)
  await json(submit('email', 'finish', fields))
  assert.equal((await submit('email', 'finish', fields)).status, 409)
  const { connection } = (await summary()).email
  assert.equal(connection.method, 'oauth')
  const state = await json(call('/api/state'))
  assert.equal(state.accountMail, 'configured')
  assert.equal(db.kind, 'sqlite')
  const raw = await db.unit((tx) => tx.rows(sql`SELECT * FROM credentials`))
  const serialized = JSON.stringify([state, await summary(), raw, await snapshot(db)])
  for (const hidden of [
    password,
    env.TENON_SETTINGS_KEY,
    env.CLOUDFLARE_OAUTH_CLIENT_SECRET!,
    flow.code,
    refresh(0),
    'synthetic-access-0',
  ])
    assert.ok(!serialized.includes(hidden))
  const now = Date.now()
  t.mock.method(Date, 'now', () => now + 250000)
  const check = () =>
    submit('email', 'test', { password, version: connection.version }, { 'idempotency-key': 'unique-email-test' })
  await json(check())
  assert.equal(remote.refreshCount, 1)
  assert.equal((await check()).status, 409)
  assert.equal(mail.length, 1)
  assert.equal(mail[0].to, owner)
  assert.deepEqual(mail[0].from, { name: 'Studio', address: 'noreply@example.org' })
  const address = 'subscriber@example.org'
  const sent = await json(call('/api/auth/otp/send', { email: address }, { cookie: '' }))
  assert.equal(sent.previewCode, undefined)
  const code = mail[1].text.match(/\b\d{6}\b/)![0]
  assert.equal(mail[1].to, address)
  const loggedIn = await json(call('/api/auth/otp/verify', { email: address, code }, { cookie: '' }))
  assert.equal(loggedIn.user.email, address)
  await json(submit('email', 'disconnect', { password, version: connection.version }))
  assert.deepEqual(revoked, [refresh(1)])
  assert.equal((await json(call('/api/state'))).accountMail, 'unavailable')
})

test('R2 直连允许创建私有桶、试写读取和清理，实际上传头像并在改为公开时阻止新写入', async (t) => {
  const { db, env, session, register, summary, start, submit, objects, remote } = await fixture(t, {
    CLOUDFLARE_OAUTH_CLIENT_SECRET: undefined,
  })
  const member = await register('member', false)
  const flow = await start('r2')
  assert.match(flow.url.searchParams.get('scope')!, /workers-r2\.write/)
  assert.equal((await flow.complete()).searchParams.get('outcome'), 'select')
  const fields = { accountId, bucket_name: 'published' }
  assert.deepEqual((await json(submit('r2', 'options', fields))).domains, ['files.example.org'])
  assert.equal(
    (await submit('r2', 'finish', { ...fields, siteFiles: true, domain: 'files.example.org' })).status,
    409,
  )
  assert.equal((await submit('r2', 'finish', { ...fields, domain: 'unrelated.example.org' })).status, 400)
  assert.equal((await submit('r2', 'finish', { ...fields, create: true })).status, 409)
  await json(submit('r2', 'finish', { accountId, bucket_name: 'private-assets', siteFiles: true, create: true }))
  const { connection } = (await summary()).r2
  assert.equal(connection.bucket, 'private-assets')
  const now = Date.now()
  t.mock.method(Date, 'now', () => now + 250000)
  const check = () => submit('r2', 'test', { version: connection.version, password })
  await json(check())
  assert.equal(remote.refreshCount, 1)
  assert.equal(objects.size, 0)
  const api = createApi(db, env)
  const photo = Uint8Array.from(jpeg({ width: 1, height: 1, data: Buffer.from([0, 0, 0, 255]) }).data)
  const avatar = (cookie: string, id?: string) =>
    api(
      new Request(site + '/api/account/avatar' + (id ? '/' + id : ''), {
        method: id ? 'GET' : 'POST',
        headers: { origin: site, cookie, 'Content-Type': 'image/jpeg' },
        body: id ? undefined : photo,
      }),
    )
  const { id } = await json(avatar(session), 201)
  assert.ok(objects.has('uploads/site/avatars/' + id))
  assert.equal((await avatar(session, id)).headers.get('content-type'), 'image/jpeg')
  assert.equal((await avatar(member, id)).status, 404)
  remote.published = true
  assert.equal((await avatar(session)).status, 409)
  assert.equal(objects.size, 1)
  remote.failDelete = true
  assert.equal((await check()).status, 502)
})

test('手动配置与可选代理隔离，拒绝非 Cloudflare 端点和陈旧版本，代理密钥保密并用于签名读写', async (t) => {
  const { db, env, call, summary, start, submit, remote, mail, s3, calls } = await fixture(t, {
    CLOUDFLARE_OAUTH_CLIENT_ID: undefined,
    TENON_CLOUDFLARE_CONNECT_URL: broker,
  })
  assert.equal(
    (await submit('r2', 'manual', { ...bucket, endpoint: 'https://foreign.invalid', password })).status,
    400,
  )
  await json(submit('email', 'manual', { password, ...email }))
  const first = (await summary()).email.connection
  assert.equal(first.method, 'manual')
  assert.equal((await submit('email', 'manual', { password, ...email })).status, 409)
  for (const service of ['email', 'r2'] as const) {
    const flow = await start(service, service === 'email' ? first.version : undefined)
    assert.equal(flow.url.origin + flow.url.pathname, broker + '/api/connect/cloudflare/start')
    assert.equal(flow.url.searchParams.get('domain'), 'example.org')
    assert.equal((await flow.complete()).searchParams.get('outcome'), 'connected')
    assert.equal((await flow.complete()).searchParams.get('outcome'), 'expired')
    const { connection } = (await summary())[service]
    assert.equal(connection.method, 'broker')
    await json(submit(service, 'test', { password, version: connection.version }))
  }
  assert.equal(remote.exchanges, 2)
  assert.equal(mail.length, 1)
  assert.deepEqual(
    calls.filter((c) => c.startsWith('S3')),
    ['S3 PUT', 'S3 GET', 'S3 DELETE'],
  )
  assert.equal(s3.size, 0)
  const settings = await requestSettings(db, env)
  assert.equal(settings.resultStorage?.publicUrl, bucket.domain + '/' + bucket.upload_path)
  assert.equal(settings.connectedFiles, undefined)
  const output = JSON.stringify([await summary(), await json(call('/api/state')), await snapshot(db)])
  for (const secret of [bucket.secret_key, bucket.access_key, email.api_token]) assert.ok(!output.includes(secret))
})

test('取消选择撤回临时授权，重放回调不能再次兑换；跨实例同时刷新仅消费一次，失败时不回退旧令牌', async (t) => {
  const { db, env, start, summary, submit, revoked, refresh, tokens, mail, remote } = await fixture(t)
  const pending = await start('r2')
  const race = await Promise.all([pending.complete(), pending.complete()])
  assert.equal(race.filter((url) => url.searchParams.get('outcome') === 'select').length, 1)
  assert.equal(tokens.length, 1)
  assert.deepEqual(await json(submit('r2', 'cancel')), { ok: true, revoked: true })
  assert.deepEqual(revoked, [refresh(0)])
  assert.equal((await summary()).r2.pending, false)
  assert.equal((await submit('r2', 'options')).status, 409)
  const begin = await start('email')
  assert.equal((await begin.complete()).searchParams.get('outcome'), 'select')
  await json(submit('email', 'finish', { accountId, zoneId, sender_email: sender }))
  const { connection } = (await summary()).email
  let stamp = Date.now() + 250000
  t.mock.method(Date, 'now', () => stamp)
  const access = async () => (await requestSettings(db, env)).cloudflareAccess!('email')
  const results = await Promise.all([access(), access(), access()])
  assert.deepEqual(results, Array(3).fill('synthetic-access-1'))
  assert.equal(remote.refreshCount, 1)
  stamp += 250000
  remote.failRefresh = true
  const failed = await submit('email', 'test', { password, version: connection.version })
  assert.equal(failed.status, 502)
  assert.equal(mail.length, 0)
  assert.equal(remote.refreshCount, 2)
  assert.ok(!(await failed.text()).includes(refresh(1)))
})

test('部署凭据覆盖数据库连接，站点密钥不匹配或旧凭据回调均不再发送', async (t) => {
  const { db, env, call, start, submit, summary, calls } = await fixture(t)
  const pending = await start('email')
  await json(submit('email', 'manual', { ...email, password }))
  const { connection } = (await summary()).email
  assert.equal((await pending.complete()).searchParams.get('outcome'), 'expired')
  const action = { service: 'email', action: 'test', password, version: connection.version }
  const deployed = createApi(db, { ...env, CLOUDFLARE_EMAIL_API_TOKEN: '', CLOUDFLARE_EMAIL_ACCOUNT_ID: '' })
  assert.equal((await call(route, action, {}, deployed)).status, 403)
  const mismatch = createApi(db, { ...env, TENON_SETTINGS_KEY: '4'.repeat(64) })
  const blocked = await call(route, action, {}, mismatch)
  assert.ok(blocked.status >= 400)
  assert.ok(!(await blocked.text()).includes(email.api_token))
  assert.equal(calls.length, 0)
  await json(submit('r2', 'manual', { ...bucket, password }))
  const { version } = (await summary()).r2.connection
  const off = { ...env, TENON_CLOUDFLARE_ADMIN:'false' }
  const disabled = await requestSettings(db, off)
  assert.equal(disabled.CLOUDFLARE_EMAIL_API_TOKEN, undefined)
  assert.equal(disabled.testR2, undefined)
  assert.equal((await call(route, action, {}, createApi(db, off))).status, 403)
  assert.equal((await requestSettings(db, env)).CLOUDFLARE_EMAIL_API_TOKEN, email.api_token)
  await json(submit('r2', 'test', { version, password }))
  assert.deepEqual(calls, ['S3 PUT', 'S3 GET', 'S3 DELETE'])
})

test('本地 D1 跨实例保存和消费授权，签发凭据按服务隔离', async (t) => {
  const proxy = await localD1()
  t.after(() => proxy.dispose())
  const { db, env, call, start, submit, summary, tokens } = await fixture(t, {}, proxy.env.DB)
  const flow = await start('email')
  const results = await Promise.all([flow.complete(), flow.complete()])
  assert.equal(results.filter((r) => r.searchParams.get('outcome') === 'select').length, 1)
  assert.equal(tokens.length, 1)
  await json(submit('email', 'finish', { accountId, zoneId, sender_email: sender }))
  const { email, r2 } = await json(call(route, undefined, {}, createApi(db, env)))
  assert.equal(email.connection.from, sender)
  assert.equal(r2.connection, undefined)
  assert.equal((await requestSettings(db, env)).EMAIL_PROVIDER, 'cloudflare')
  await json(submit('email', 'disconnect', { password, version: email.connection.version }))
  assert.equal((await summary()).email.connection, undefined)
})
