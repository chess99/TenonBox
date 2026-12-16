import assert from 'node:assert/strict'
import { test } from 'node:test'
import { enabled } from '../product.ts'
import { createApi, type Settings } from './api.ts'
import { sqliteStore } from './local.ts'
import { read, write } from './model.ts'
import { isolated } from './api.ts'

const origin = 'https://localhost'
const person = { email: 'owner@example.org', name: '橙子', password: 'Unique-Password-For-Tests' }
const other = { ...person, email: 'user@example.org' }
function fixture(env: Settings = { TENON_SANDBOX: 'true' }) {
  const db = sqliteStore(':memory:')
  const handle = createApi(db, env)
  const execute = (path: string, data?: object, headers: Record<string, string> = {}) =>
    handle(new Request(origin + '/api/' + path, {
      method: data ? 'POST' : 'GET',
      headers: { origin, 'content-type': 'application/json', 'idempotency-key': crypto.randomUUID(), ...headers },
      body: data && JSON.stringify(data),
    }))
  const register = async (data = person) => {
    const result = await execute('auth/register', data)
    assert.equal(result.status, 200)
    const cookie = result.headers.get('set-cookie')!
    assert.match(cookie, /HttpOnly; SameSite=Lax;.*Secure/)
    return { headers: { cookie: cookie.split(';')[0] }, ...await result.json() }
  }
  return { db, execute, register, store: isolated(db, env) }
}

test('邮箱验证、重置、旧会话与一次性令牌', async () => {
  const { db, execute, register } = fixture()
  const account = await register()
  const tokenOf = (url: string) => new URL(url, origin).searchParams.get('token')
  const verify = () => execute('auth/verify', { token: tokenOf(account.previewUrl) })
  assert.equal((await verify()).status, 200)
  assert.equal((await verify()).status, 400)
  assert.equal((await (await execute('state', undefined, account.headers)).json()).user.verified, true)
  const forgot = await (await execute('auth/forgot', { email: person.email })).json()
  const token = tokenOf(forgot.previewUrl)!
  const password = 'ChangedSecret1234'
  const reset = () => execute('auth/reset', { password, token })
  assert.equal((await reset()).status, 200)
  assert.equal((await reset()).status, 400)
  assert.equal((await (await execute('state', undefined, account.headers)).json()).user, null)
  assert.equal((await execute('auth/login', person)).status, 401)
  assert.equal((await execute('auth/login', { ...person, password })).status, 200)
  const { body } = await db.load()
  for (const raw of [person.password, password, token, account.headers.cookie.split('=')[1]]) assert(!body.includes(raw))
  assert.equal((await createApi(db, {})(new Request(origin + '/api/state'))).status, 503)
})

test('生产管理员需验证，环境配置变更即时撤销权限，密钥保持私有', async t => {
  let url = ''
  const env = { APP_URL: origin, ADMIN_EMAIL: person.email, EMAIL_FROM: 'test@example.org', RESEND_API_KEY: 'private-key' }
  t.mock.method(globalThis, 'fetch', async (input: string, init: RequestInit) => {
    if (input.endsWith('/emails')) url = JSON.parse(String(init.body)).text.split('\n')[1]
    return Response.json({})
  })
  const { db, register, execute } = fixture(env)
  const { headers, user, previewUrl } = await register()
  assert.equal(user.role, 'user')
  assert.equal(previewUrl, undefined)
  assert.equal((await execute('actions/service.test', { id: 'email' }, headers)).status, 403)
  const token = new URL(url).searchParams.get('token')
  assert.equal((await execute('auth/verify', { token })).status, 403)
  assert.equal((await execute('auth/verify', { token }, headers)).status, 200)
  const state = await (await execute('state', undefined, headers)).json()
  assert.equal(state.user.role, 'admin')
  assert(!JSON.stringify(state).includes(env.RESEND_API_KEY))
  assert.equal((await execute('actions/service.test', { id: 'email' }, headers)).status, 200)
  const api = createApi(db, { ...env, ADMIN_EMAIL: other.email })
  assert.equal((await (await api(new Request(origin + '/api/state', { headers }))).json()).user.role, 'user')
})

test('角色变更撤销会话，停用阻止登录，所有者受保护', async () => {
  const { execute, register } = fixture()
  const owner = await register()
  const user = await register(other)
  const update = (input: object, headers = owner.headers) => execute('actions/user.update', input, headers)
  assert.equal((await update({ id: user.user.id, role: 'admin' }, user.headers)).status, 403)
  assert.equal((await update({ id: owner.user.id, disabled: true })).status, 403)
  assert.equal((await update({ id: user.user.id, role: 'admin' })).status, 200)
  assert.equal((await (await execute('state', undefined, user.headers)).json()).user, null)
  assert.equal((await (await execute('auth/login', other)).json()).user.role, 'admin')
  assert.equal((await update({ id: user.user.id, disabled: true })).status, 200)
  assert.equal((await execute('auth/login', other)).status, 403)
  assert.equal((await update({ id: user.user.id, disabled: false, role: 'user' })).status, 200)
  assert.equal((await (await execute('auth/login', other)).json()).user.role, 'user')
})

test('令牌期限、审批时重验、幂等键篡改与并发写入', { skip: !enabled('agents') || !enabled('billing') }, async () => {
  const { store, execute, register } = fixture()
  const owner = await register()
  const create = (days: number) => execute('actions/agent.create', {
    name: 'ops', expiresInDays: days, scopes: ['credits.grant'],
  }, owner.headers)
  assert.equal((await create(0)).status, 400)
  const { token } = await (await create(1)).json()
  const headers = { authorization: 'Bearer ' + token, 'idempotency-key': 'retry' }
  const input = { userId: owner.user.id, amount: 20 }
  const send = () => execute('actions/credits.grant', input, headers)
  const responses = await Promise.all(Array.from({ length: 5 }, send))
  const ids = await Promise.all(responses.map(async r => (await r.json()).approvalId))
  assert(ids[0])
  assert.equal(new Set(ids).size, 1)
  assert.equal((await execute('actions/credits.grant', { ...input, amount: 21 }, headers)).status, 409)
  await write(store, s => { s.agents[0].expiresAt = Date.now() - 1 })
  assert.equal((await send()).status, 401)
  assert.equal((await execute('actions/approval.decide', { id: ids[0], approve: true }, owner.headers)).status, 403)
  assert.equal((await read(store)).approvals[0].status, 'pending')
})

test('OAuth 回调校验状态、通过供应商已验证邮箱登录', async t => {
  const { execute } = fixture({ GOOGLE_CLIENT_ID: 'public', GOOGLE_CLIENT_SECRET: 'private', APP_URL: origin })
  const begin = await execute('auth/oauth/google')
  const state = new URL(begin.headers.get('location')!).searchParams.get('state')
  const cookie = begin.headers.get('set-cookie')!.split(';')[0]
  const callback = (state: string) => execute('auth/oauth/google/callback?code=test&state=' + state, undefined, { cookie })
  const mock = t.mock.method(globalThis, 'fetch', async (url: string) => Response.json(
    url.includes('token') ? { access_token: 'only-on-server' } : { email_verified: true, email: person.email }))
  assert.equal((await callback('fake')).headers.get('location'), '/?error=oauth')
  assert.equal(mock.mock.callCount(), 0)
  const response = await callback(state!)
  assert.equal(response.headers.get('location'), '/')
  assert(response.headers.getSetCookie().some(v => v.startsWith('tenon_session=')))
})

test('跨站写入与邮箱限流', async () => {
  const { execute } = fixture()
  const path = 'auth/forgot'
  assert.equal((await execute(path, other, { origin: 'https://example.org' })).status, 403)
  for (let i = 0; i < 4; i++) assert.equal((await execute(path, other)).status, 200)
  assert.equal((await execute(path, other)).status, 429)
})

test('事务通知跨实例互斥、重试与签名，仅投递最小字段', async t => {
  const { flush } = await import('./outbox.ts')
  const { createHmac } = await import('node:crypto')
  const env = { NOTIFY_WEBHOOK_URL: 'https://example.invalid/events', NOTIFY_SECRET: 'only-test-key' }
  const { store, register } = fixture(env)
  const bodies: string[] = []
  const mock = t.mock.method(globalThis, 'fetch', async (_input: string, init: RequestInit) => {
    const headers = new Headers(init.headers)
    const body = String(init.body)
    const timestamp = headers.get('x-tenon-timestamp')
    const expected = createHmac('sha256', env.NOTIFY_SECRET).update(timestamp + '.' + body).digest('hex')
    assert.equal(headers.get('x-tenon-signature'), 'sha256=' + expected)
    assert.deepEqual(Object.keys(JSON.parse(body)).sort(), ['createdAt', 'id', 'operation'])
    bodies.push(body)
    return new Response(null, { status: bodies.length === 1 ? 503 : 204 })
  })
  await register()
  const tick = () => flush(store, env)
  await Promise.all([tick(), tick(), tick()])
  assert.equal(mock.mock.callCount(), 1)
  const failed = (await read(store)).deliveries[0]
  assert.equal(failed.lastError, 'HTTP 503')
  assert.equal(failed.attempts, 1)
  await tick()
  assert.equal(mock.mock.callCount(), 1)
  await write(store, s => { s.deliveries[0].nextAt = 0 })
  await tick()
  assert.equal(mock.mock.callCount(), 2)
  assert.equal(bodies[0], bodies[1])
  assert.equal((await read(store)).deliveries[0].status, 'sent')
})

test('文章首屏元数据和正文转义用户内容', { skip: !enabled('content') }, async () => {
  const { db, store } = fixture()
  const { renderPage } = await import('./seo.ts')
  const body = '</noscript><script>bad()</script> & "$&"'
  await write(store, s => s.domain.posts.push({
    id: 'post', userId: 'owner', createdAt: 1, updatedAt: 1, title: '标题<script>', slug: 'post', body,
  }))
  const template = '<title>title</title><meta name="description" content="x"><body></body>'
  const html = await renderPage(template, new URL(origin + '/blog/post'), db, { TENON_SANDBOX: 'true' })
  assert(!html.includes('<script>'))
  assert(html.includes('标题&lt;script&gt;'))
  assert(html.includes('&lt;/noscript&gt;'))
  assert(html.includes('og:type" content="article'))
})

test('Agent 报价预览、审批变价回滚与重提', { skip: !enabled('agents') || !enabled('billing') }, async () => {
  const { register, execute, store } = fixture()
  const owner = await register()
  const { token } = await (await execute('actions/agent.create',
    { name: '购买助手', scopes: ['billing.checkout'] }, owner.headers)).json()
  const agent = { authorization: 'Bearer ' + token }
  const request = (headers = agent) => execute('actions/billing.checkout', { planId: 'spark' }, headers)
  const preview = await (await request({ ...agent, 'x-preview': 'true' } as typeof agent)).json()
  assert.equal(preview.quote.price, 900)
  assert.equal(preview.quote.credits, 100)
  const { approvalId } = await (await request()).json()
  assert.equal((await read(store)).approvals[0].quote?.price, 900)
  const update = await execute('actions/billing.plan', { id: 'spark', name: 'Spark', price: 1234,
    interval: 'once', enabled: true, credits: 40 }, owner.headers)
  assert.equal(update.status, 200)
  const approve = (id: string) => execute('actions/approval.decide', { id, approve: true }, owner.headers)
  assert.equal((await approve(approvalId)).status, 409)
  assert.equal((await read(store)).domain.orders.length, 0)
  const changed = await (await request()).json()
  assert.equal((await approve(changed.approvalId)).status, 200)
  assert.equal((await read(store)).domain.orders[0].amount, 1234)
})

test('关闭计费模块会隐藏目录与会员，同时拒绝管理员发放', async () => {
  const { product } = await import('../product.ts')
  const { register, execute } = fixture()
  const owner = await register()
  const original = product.features
  try {
    product.features = original.filter(f => f !== 'billing')
    const state = await (await execute('state', undefined, owner.headers)).json()
    assert.deepEqual(state.data.plans, [])
    assert.deepEqual(state.data.admin.plans, [])
    assert.equal(state.data.membership, null)
    assert.equal((await execute('actions/billing.gift',
      { userId: owner.user.id, planId: 'studio-month', memberDays: 7 }, owner.headers)).status, 403)
  } finally { product.features = original }
})

test('MCP 单项查询授权只读且不继承全站管理权限', { skip: !enabled('agents') || !enabled('billing') }, async () => {
  const { execute, register } = fixture()
  const owner = await register()
  const member = await register(other)
  const input = { name: '订单查询', scopes: ['billing.orders'] }
  assert.equal((await execute('actions/agent.create', input, member.headers)).status, 400)
  const { token } = await (await execute('actions/agent.create', input, owner.headers)).json()
  const headers = { authorization: 'Bearer ' + token }
  const call = async (method: string, params = {}) => {
    const response = await execute('mcp', { jsonrpc: '2.0', id: 1, method, params }, headers)
    return (await response.json()).result
  }
  const { tools } = await call('tools/list')
  assert.equal(tools.length, 1)
  assert.equal(tools[0].name, 'billing.orders')
  assert.equal(tools[0].annotations.readOnlyHint, true)
  const checkout = await execute('actions/billing.checkout', { planId: 'spark' }, member.headers)
  const { orderId } = await checkout.json()
  await execute('actions/billing.pay', { orderId }, member.headers)
  const result = await call('tools/call', { name: 'billing.orders', arguments: { userId: member.user.id } })
  assert.equal(result.structuredContent.total, 1)
  assert.equal(result.structuredContent.items[0].id, orderId)
  assert.ok(!JSON.stringify(result).includes('sandbox:'))
  assert.ok(!JSON.stringify(result).includes(member.user.email))
  for (const name of ['admin.read', 'admin.users', 'billing.refunds', 'billing.refund']) {
    const denied = await call('tools/call', { name, arguments: {} })
    assert.equal(denied.isError, true)
  }
})
