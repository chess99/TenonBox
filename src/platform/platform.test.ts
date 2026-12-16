import assert from 'node:assert/strict'
import { test } from 'node:test'
import { enabled, product } from '../product.ts'
import { createApi, type Settings } from './api.ts'
import { sqliteStore } from './local.ts'
import { record } from './model.ts'
import { pay, refund } from '../domain/commerce.ts'
import { sql } from 'drizzle-orm'
import { maintain, reconcileModules, read as select, write } from './db/select.ts'
import type { RelationalDb } from './storage.ts'
import { a, b, admin, setup } from '../domain/fixtures.ts'
import { access } from './db/repo.ts'
import { search } from './db/search.ts'
import { backup, restore, snapshot, verify } from './backup.ts'

const read = (db: RelationalDb) => select(db, async q => {
  await q.roles(sql`1=1`)
  q.s.approvals = await q.repo.list('approvals', sql`ORDER BY created_at DESC`)
  q.s.deliveries = await q.repo.list('outboxDeliveries', sql``)
  q.s.audit = await q.repo.list('auditLogs', sql``)
  q.s.domain.orders = await q.repo.list('orders', sql``)
  q.s.domain.posts = await q.repo.list('posts', sql``)
})
import { isolated } from './api.ts'

const origin = 'https://localhost'
const person = { email: 'owner@example.org', name: '橙子', password: 'Unique-Password-For-Tests' }
const other = { ...person, email: 'user@example.org' }
async function fixture(env: Settings = { TENON_SANDBOX: 'true' }) {
  const db = await sqliteStore(':memory:', env.TENON_SANDBOX === 'true' ? 'sandbox' : 'production')
  const handle = createApi(db, env)
  const execute = (path: string, data?: object, headers: Record<string, string> = {}) =>
    handle(new Request(origin + '/api/' + path, {
      method: data ? 'POST' : 'GET',
      headers: { origin, 'content-type': 'application/json', 'idempotency-key': crypto.randomUUID(), ...headers },
      body: data && JSON.stringify(data),
    }))
  const register = async (data: typeof person & { ref?: string } = person) => {
    const result = await execute('auth/register', data)
    assert.equal(result.status, 200)
    const cookie = result.headers.get('set-cookie')!
    assert.match(cookie, /HttpOnly; SameSite=Lax;.*Secure/)
    return { headers: { cookie: cookie.split(';')[0] }, ...await result.json() }
  }
  return { db, execute, register, store: isolated(db, env) }
}

test('沙盒和生产空库的访客请求不会阻止后续 API 为导入账户补齐模块数据', async t => {
  for (const env of [{ TENON_SANDBOX: 'true' }, { TENON_SANDBOX: 'false' }]) {
    const { db, execute } = await fixture(env)
    t.after(() => db.close())
    assert.equal((await execute('state')).status, 200)
    await db.atomic([
      { query: sql`INSERT INTO users (id,email,name,role,verified,created_at)
          VALUES ('imported','imported@example.org','导入用户','user',1,1)`, expected: 1 },
      { query: sql`INSERT INTO workspaces (id,name,kind,owner_user_id,created_at)
          VALUES ('personal','个人','personal','imported',1)`, expected: 1 },
      { query: sql`INSERT INTO workspace_members VALUES ('personal','imported','owner')`, expected: 1 },
    ])
    assert.equal((await execute('state')).status, 200)
    const { plans, referrals } = await snapshot(db)
    assert.equal(plans.length, 3)
    assert.equal(referrals[0].user_id, 'imported')
    assert.match(String(referrals[0].code), /^[A-F0-9]{16}$/)
  }
})

test('已有账户启用计费和推广后补齐商品与邀请码，重试保留定制和主动清空的目录', async t => {
  const { db, execute, register } = await fixture()
  const features = product.features
  t.after(async () => { product.features = features; await db.close() })
  const idle = { billingSeeded: false, referralsBackfilled: 0 }
  assert.equal((await execute('state')).status, 200)
  assert.deepEqual(await reconcileModules(db), idle)
  await assert.rejects(backup(db, crypto.randomUUID()), /数据库为空/)
  product.features = []
  const { headers } = await register()
  await register(other)
  const old = await snapshot(db)
  assert.deepEqual([old.plans, old.referrals, old.app_config], [[], [], []])
  product.features = ['billing', 'affiliate']
  const results = await Promise.all([reconcileModules(db), reconcileModules(db)])
  assert.deepEqual(results, [{ billingSeeded: true, referralsBackfilled: 2 }, idle])
  const data = await snapshot(db)
  assert.deepEqual(data.plans.map(p => p.sort_order).sort(), [0, 1, 2])
  assert.equal(new Set(data.referrals.map(r => r.code)).size, 2)
  assert(data.referrals.every(r => /^[A-F0-9]{16}$/.test(String(r.code)) && r.invited_by === null))
  assert.equal((await execute('actions/billing.checkout', { planId: 'spark' }, headers)).status, 200)
  await db.atomic([
    { query: sql`DELETE FROM app_config WHERE key='module:billing:seeded'`, expected: 1 },
    { query: sql`UPDATE plans SET price=987 WHERE id='spark'`, expected: 1 },
    { query: sql`DELETE FROM plans WHERE id <> 'spark'`, expected: 2 },
  ])
  assert.deepEqual(await reconcileModules(db), idle)
  const custom = await snapshot(db)
  assert.deepEqual(custom.plans.map(p => p.price), [987])
  assert.deepEqual(custom.referrals, data.referrals)
  assert.equal(custom.app_config.find(c => c.key === 'module:billing:seeded')?.value_json, 'true')
  await db.atomic([{ query: sql`DELETE FROM plans`, expected: 1 }])
  assert.deepEqual(await reconcileModules(db), idle)
  assert.deepEqual((await snapshot(db)).plans, [])
})

test('旧版快照兼容，历史表只允许受管行，重新安装后复核类型和归属', async t => {
  const { db, register } = await fixture()
  const target = await sqliteStore(':memory:')
  t.after(async () => { await db.close(); await target.close() })
  await register()
  const password = crypto.randomUUID()
  const archive = verify(await backup(db, password), password)
  delete archive.scope
  delete archive.retained
  const invalid = (retained: typeof archive.tables) =>
    assert.rejects(restore(target, { ...archive, retained }, true, false, { skipRetained: true }), /备份数据/)
  await invalid({ unknown: [] })
  await invalid({ users: [] })
  await invalid({ referrals: [{ code: {} }] })
  await invalid({ referrals: archive.tables.referrals })
  const referrals = archive.tables.referrals
  archive.tables.referrals = []
  await invalid({ referrals: [{ ...referrals[0], user_id: 'missing' }] })
  archive.tables.referrals = referrals
  await restore(target, archive, true)
  assert.deepEqual((await snapshot(target)).referrals.map(row => ({ ...row })), referrals)
})

test('20 首沙盒音乐仅投影媒体路径，按会话和工作区读取原始作品', {
  skip: !enabled('ai') || !enabled('billing'),
}, async t => {
  const { db, register, execute } = await fixture()
  t.after(() => db.close())
  const owner = await register(), member = await register(other)
  const { headers } = member
  assert.equal((await execute('actions/credits.grant', { userId: member.user.id, amount: 150 }, owner.headers)).status, 200)
  const generate = async (kind: string, prompt: string, session = headers) => {
    const { taskId } = await (await execute('actions/ai.create', { kind, prompt }, session)).json()
    assert.ok(taskId)
    const res = await execute('actions/ai.finish', { taskId, success: true }, session)
    assert.equal(res.status, 200)
    assert.deepEqual(await res.json(), { taskId, status: 'succeeded', pending: false })
    return taskId
  }
  let id = ''
  for (let i = 1; i <= 20; i++) id = await generate('music', '清晨的乐曲 ' + i)
  const state = await execute('state', undefined, headers)
  const raw = await state.text()
  t.diagnostic(`20 首沙盒音乐 /api/state ${Buffer.byteLength(raw)} bytes`)
  assert.equal(state.status, 200)
  assert(!raw.includes('data:audio/wav;base64'))
  const { data } = JSON.parse(raw)
  assert.equal(data.tasks.length, 20)
  const path = 'tasks/' + id + '/media.wav'
  assert.equal(data.tasks[0].output, '/api/' + path)
  const page = await (await execute('actions/my.tasks', {}, headers)).json()
  assert.deepEqual(page.items.map((v: { output: string }) => v.output), data.tasks.map((v: { output: string }) => v.output))
  const wav = await execute(path, undefined, headers)
  assert.equal(wav.status, 200)
  assert.equal(wav.headers.get('content-type'), 'audio/wav')
  assert.equal(wav.headers.get('cache-control'), 'private, max-age=3600')
  assert.equal(wav.headers.get('x-content-type-options'), 'nosniff')
  const bytes = Buffer.from(await wav.arrayBuffer())
  assert.equal(bytes.toString('ascii', 0, 4), 'RIFF')
  assert.equal(bytes.toString('ascii', 8, 12), 'WAVE')
  assert.equal(bytes.readUInt32LE(4), bytes.length - 8)
  assert.equal((await execute(path, undefined, owner.headers)).status, 404)
  assert.equal((await execute(path)).status, 401)
  assert.equal((await execute(path, undefined, { ...headers, authorization: 'Bearer test' })).status, 403)
  assert.equal((await execute(path.replace('.wav', '.svg'), undefined, headers)).status, 404)
  const pending = await (await execute('actions/ai.create', { kind: 'music', prompt: '等待' }, headers)).json()
  assert.equal((await execute('tasks/' + pending.taskId + '/media.wav', undefined, headers)).status, 404)
  await execute('actions/ai.finish', { taskId: pending.taskId, success: false }, headers)
  assert.equal((await execute('tasks/' + pending.taskId + '/media.wav', undefined, headers)).status, 404)
  for (const kind of ['image', 'video']) {
    const taskId = await generate(kind, '<script>试验')
    const svg = await execute('tasks/' + taskId + '/media.svg?download=1', undefined, headers)
    assert.equal(svg.headers.get('content-type'), 'image/svg+xml; charset=utf-8')
    assert.match(svg.headers.get('content-disposition')!, /attachment; filename="[^"]+\.svg"/)
    const body = await svg.text()
    assert.match(body, /^<svg/)
    assert(!body.includes('<script>'))
    if (kind === 'video') assert.match(body, /animateTransform/)
  }
  assert(Buffer.byteLength(raw) < 16 * 1024)
  assert.equal((await execute('actions/credits.grant', { userId: owner.user.id, amount: 150 }, owner.headers)).status, 200)
  for (let i = 1; i <= 20; i++) await generate('music', '清晨的乐曲 ' + i, owner.headers)
  const admin = await execute('state', undefined, owner.headers)
  const body = await admin.text()
  assert.equal(JSON.parse(body).data.tasks.length, 20)
  t.diagnostic(`管理员 20 首沙盒音乐 /api/state ${Buffer.byteLength(body)} bytes`)
  assert(Buffer.byteLength(body) < 16 * 1024)
})

test('101 轮对话保留首轮标题，101 个对话均可分页，隔离账户与作用域', {
  skip: !enabled('ai') || !enabled('billing'),
}, async t => {
  const { db, register, execute } = await fixture()
  t.after(() => db.close())
  const owner = await register(), member = await register(other)
  const { headers } = member
  const userId = member.user.id
  const query = async (name: string, input: object) => {
    const response = await execute('actions/' + name, input, headers)
    assert.equal(response.status, 200, name)
    return response.json()
  }
  assert.equal((await execute('actions/credits.grant', { userId, amount: 101 }, owner.headers)).status, 200)
  let id: string | undefined
  const title = '山谷来信 · 第一轮' + '春日'.repeat(22)
  for (let i = 1; i <= 101; i++) {
    const turn = await query('ai.chat', { id, prompt: i === 1 ? title : '第' + i + '轮' })
    id ??= turn.id
    assert.equal(turn.id, id)
    await query('ai.finish', { taskId: turn.taskId, success: true })
  }
  const preview = (await (await execute('state', undefined, headers)).json()).data.conversations[0]
  assert.equal(preview.title, title)
  assert(!('turns' in preview))
  const list = await query('my.conversations', {})
  assert.equal(list.total, 1)
  const chat = list.items[0]
  assert.equal(chat.title, title)
  assert.equal(chat.turnCount, 101)
  assert.deepEqual(preview, chat)
  const recent = await query('my.conversation', { id, limit: 100 })
  const first = await query('my.conversation', { id, offset: 100, limit: 10 })
  assert.equal(recent.total, 101)
  assert.equal(recent.turns.length, 100)
  assert.equal(recent.turns[0].prompt, '第2轮')
  assert.equal(recent.turns.at(-1).prompt, '第101轮')
  assert.equal(recent.title, title)
  assert.equal(first.title, title)
  assert.equal(first.turns.length, 1)
  assert.equal(first.turns[0].prompt, title)
  assert.equal(first.turns[0].createdAt, chat.createdAt)
  assert.equal(recent.turns.at(-1).createdAt, chat.updatedAt)
  assert.deepEqual((await query('my.conversation', { id, offset: 101 })).turns, [])
  assert.equal((await execute('actions/my.conversation', { id }, owner.headers)).status, 404)
  assert.equal((await execute('actions/my.conversation', { id })).status, 401)
  assert.equal((await execute('actions/my.conversations', { userId }, owner.headers)).status, 400)
  if (enabled('agents')) {
    const { token } = await query('agent.create', { name: '只读标题', scopes: ['my.conversations'] })
    const machine = { authorization: 'Bearer ' + token }
    assert.equal((await execute('actions/my.conversations', {}, machine)).status, 200)
    assert.equal((await execute('actions/my.conversation', { id }, machine)).status, 403)
  }
  await write(db, async () => {}, s => {
    for (let i = 0; i < 100; i++) s.domain.tasks.push({
      id: crypto.randomUUID(), conversationId: crypto.randomUUID(), userId, createdAt: chat.updatedAt + 1,
      kind: 'text', style: 'chat', prompt: '新会话' + i, output: '回复', cost: 1, status: 'succeeded', holds: [],
    })
  })
  const page = await query('my.conversations', { limit: 100 })
  assert.equal(page.total, 101)
  assert.equal(new Set(page.items.map((v: { id: string }) => v.id)).size, 100)
  assert.deepEqual((await query('my.conversations', { offset: 100 })).items, [chat])
  t.diagnostic('101 轮首条与标题一致，101 个会话末页可查')
})

test('101 个本人令牌可分页筛选，最早令牌撤销立即生效', { skip: !enabled('agents') }, async t => {
  const { db, register, execute } = await fixture()
  t.after(() => db.close())
  const owner = await register(), member = await register(other)
  const { headers } = member
  const create = async (name: string) => {
    const res = await execute('actions/agent.create', { name, scopes: ['my.agents'] }, headers)
    assert.equal(res.status, 200)
    return res.json()
  }
  const first = await create('最早')
  for (let i = 0; i < 100; i++) await create('令牌' + i)
  const list = async (input: object) => (await execute('actions/my.agents', input, headers)).json()
  const more = await list({ status: 'active', limit: 100 })
  assert.equal(more.total, 101)
  assert.equal(more.items.length, 100)
  const last = await list({ status: 'active', offset: 100 })
  assert.equal(last.items.length, 1)
  assert.equal(last.items[0].id, first.id)
  for (const key of ['token', 'digest', 'email']) assert(!(key in last.items[0]))
  assert.equal((await execute('actions/my.agents', {})).status, 401)
  assert.equal((await execute('actions/my.agents', { userId: member.user.id }, owner.headers)).status, 400)
  assert.equal((await (await execute('actions/my.agents', {}, owner.headers)).json()).total, 0)
  const machine = { authorization: 'Bearer ' + first.token }
  const access = () => execute('actions/my.agents', {}, machine)
  assert.equal((await access()).status, 200)
  assert.equal((await execute('actions/agent.revoke', { id: first.id }, machine)).status, 403)
  assert.equal((await execute('actions/agent.revoke', { id: last.items[0].id }, headers)).status, 200)
  assert.equal((await access()).status, 401)
  assert.equal((await list({ status: 'revoked' })).items[0].id, first.id)
  assert.equal((await list({ status: 'active' })).total, 100)
  await write(db, async q => {
    q.s.agents = await q.repo.list('agentTokens', sql`WHERE id=${more.items[0].id}`)
  }, s => { s.agents[0].expiresAt = Date.now() - 1 })
  assert.equal((await list({ status: 'expired' })).total, 1)
  t.diagnostic('101 个有效令牌末页定位最早令牌，撤销后请求返回 401')
})

test('邮箱验证、重置、旧会话与一次性令牌', async () => {
  const { db, execute, register } = await fixture()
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
  const body = JSON.stringify(await snapshot(db))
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
  const { db, register, execute } = await fixture(env)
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
  assert.equal((await (await api(new Request(origin + '/api/state', { headers }))).json()).user, null)
  const login = await api(new Request(origin + '/api/auth/login', {
    method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify(person),
  }))
  assert.equal((await login.json()).user.role, 'user')
})

test('角色变更撤销会话，停用阻止登录，所有者受保护', async () => {
  const { execute, register } = await fixture()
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
  const { store, execute, register } = await fixture()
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
  await write(store, async q => { q.s.agents = await q.repo.list("agentTokens", sql``) }, s => { s.agents[0].expiresAt = Date.now() - 1 })
  assert.equal((await send()).status, 401)
  assert.equal((await execute('actions/approval.decide', { id: ids[0], approve: true }, owner.headers)).status, 403)
  assert.equal((await read(store)).approvals[0].status, 'pending')
})

test('OAuth 回调校验状态、通过供应商已验证邮箱登录', async t => {
  const { db, execute } = await fixture({ GOOGLE_CLIENT_ID: 'public', GOOGLE_CLIENT_SECRET: 'private', APP_URL: origin })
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
  const rows = await snapshot(db)
  assert.equal(rows.workspaces.length, 1)
  assert.equal(rows.workspaces[0].kind, 'personal')
  assert.equal(rows.workspace_members[0].role, 'owner')
  assert.equal(rows.workspaces[0].owner_user_id, rows.users[0].id)
  assert.equal(rows.credit_batches[0].workspace_id, rows.workspaces[0].id)
})

test('跨站写入与邮箱限流', async () => {
  const { execute } = await fixture()
  const path = 'auth/forgot'
  assert.equal((await execute(path, other, { origin: 'https://example.org' })).status, 403)
  for (let i = 0; i < 4; i++) assert.equal((await execute(path, other)).status, 200)
  assert.equal((await execute(path, other)).status, 429)
})

test('事务通知跨实例互斥、重试与签名，仅投递最小字段', async t => {
  const { flush } = await import('./outbox.ts')
  const { createHmac } = await import('node:crypto')
  const env = { NOTIFY_WEBHOOK_URL: 'https://example.invalid/events', NOTIFY_SECRET: 'only-test-key' }
  const { store, register } = await fixture(env)
  const bodies: string[] = []
  const mock = t.mock.method(globalThis, 'fetch', async (_input: string, init: RequestInit) => {
    const headers = new Headers(init.headers)
    const body = String(init.body)
    const timestamp = headers.get('x-tenon-timestamp')
    const expected = createHmac('sha256', env.NOTIFY_SECRET).update(timestamp + '.' + body).digest('hex')
    assert.equal(headers.get('x-tenon-signature'), 'sha256=' + expected)
    assert.deepEqual(Object.keys(JSON.parse(body)).sort(),
      ['aggregateId', 'eventId', 'eventType', 'occurredAt', 'version', 'workspaceId'])
    bodies.push(body)
    return new Response(null, { status: bodies.length === 1 ? 503 : 204 })
  })
  const { user } = await register()
  const tick = () => flush(store, env)
  await Promise.all([tick(), tick(), tick()])
  assert.equal(mock.mock.callCount(), 1)
  const failed = (await read(store)).deliveries[0]
  const saved = await snapshot(store)
  const payload = JSON.parse(String(saved.outbox_deliveries[0].payload_json))
  assert.ok(payload.eventId)
  assert.deepEqual(payload, { eventId: payload.eventId, eventType: 'auth.register', workspaceId: saved.workspaces[0].id,
    aggregateId: user.id, occurredAt: user.createdAt, version: 1 })
  assert.deepEqual(JSON.parse(bodies[0]), payload)
  assert.equal(failed.lastError, 'HTTP 503')
  assert.equal(failed.attempts, 1)
  await tick()
  assert.equal(mock.mock.callCount(), 1)
  await write(store, async q => { q.s.deliveries = await q.repo.list("outboxDeliveries", sql``) }, s => { s.deliveries[0].nextAt = 0 })
  await tick()
  assert.equal(mock.mock.callCount(), 2)
  assert.equal(bodies[0], bodies[1])
  assert.equal((await read(store)).deliveries[0].status, 'sent')
})

test('升级前的空载荷投递仍使用原编号和签名正文', async t => {
  const { flush } = await import('./outbox.ts')
  const env = { NOTIFY_WEBHOOK_URL: 'https://example.invalid/events', NOTIFY_SECRET: 'test' }
  const { db, store } = await fixture(env)
  t.after(() => db.close())
  const legacy = { id: crypto.randomUUID(), operation: 'ticket.open', createdAt: Date.now() }
  await write(store, async () => {}, s => s.deliveries.push({
    ...legacy, channel: 'webhook', attempts: 0, status: 'pending', nextAt: 0,
  }))
  const mock = t.mock.method(globalThis, 'fetch', async (_url: string, options: RequestInit) => {
    assert.deepEqual(JSON.parse(String(options.body)), legacy)
    return new Response(null, { status: 204 })
  })
  await flush(store, env)
  assert.equal(mock.mock.callCount(), 1)
  assert.equal((await read(store)).deliveries[0].status, 'sent')
})

test('显式事件按渠道入队，审计、预演、幂等重放和回滚均不追加投递', {
  skip: !enabled('support') || !enabled('showcase') || !enabled('affiliate'),
}, async t => {
  const { db, store, register, execute } = await fixture({
    NOTIFY_WEBHOOK_URL: 'https://example.invalid/events', NOTIFY_SECRET: 'test', WECOM_WEBHOOK_URL: 'https://example.invalid',
  })
  t.after(() => db.close())
  const parent = await register()
  const state = async (headers: Record<string, string>) => (await execute('state', undefined, headers)).json()
  const ref = (await state(parent.headers)).data.referralCode
  const buyer = await register({ ...other, ref })
  const deliveries = async () => (await read(store)).deliveries
  const ticket = { subject: '测试', body: '正文' }
  const headers = { ...buyer.headers, 'idempotency-key': crypto.randomUUID() }
  assert.equal((await execute('actions/ticket.open', ticket, { ...headers, 'x-preview': 'true' })).status, 200)
  await write(store, async () => {}, s => record(s, buyer.user.id, 'ticket.open'))
  assert.equal((await deliveries()).length, 4)
  for (let i = 0; i < 2; i++) assert.equal((await execute('actions/ticket.open', ticket, headers)).status, 200)
  const { orderId } = await (await execute('actions/submission.create',
    { title: '展示', body: '简介', url: 'https://example.org' }, buyer.headers)).json()
  assert.ok(orderId)
  const settle = (phase: 'paid' | 'refunded', abort = false) => write(store, q => q.settlement(sql`id=${orderId}`), s => {
    const order = s.domain.orders[0]
    if (phase === 'paid') pay(s.domain, order, Date.now(), 'receipt')
    else refund(s.domain, order, Date.now())
    if (abort) throw Error('取消结算')
    return s.domain.events
  })
  await assert.rejects(settle('paid', true), /取消结算/)
  assert.equal((await read(store)).domain.orders[0].status, 'pending')
  assert.equal((await deliveries()).length, 8)
  assert.deepEqual(await settle('paid'), [])
  await settle('paid')
  assert.equal((await execute('actions/affiliate.withdraw', { amount: 100, account: 'test' }, parent.headers)).status, 200)
  await assert.rejects(settle('refunded', true), /取消结算/)
  assert.equal((await read(store)).domain.orders[0].status, 'paid')
  await settle('refunded')
  await settle('refunded')
  await settle('paid')
  const rows = await deliveries()
  const saved = await snapshot(db)
  const events = new Map(rows.map(row => [row.payload!.eventId, row.payload!]))
  assert.equal(events.size, 7)
  const entities = new Map([
    ['affiliate.withdraw', saved.withdrawals[0]], ['submission.create', saved.submissions[0]],
    ['ticket.open', saved.tickets[0]], ['order.paid', saved.orders[0]], ['order.refunded', saved.orders[0]],
  ])
  for (const row of rows) {
    const event = row.payload!
    assert.equal(event.eventType, row.operation)
    assert.deepEqual(event, events.get(event.eventId))
    const entity = entities.get(row.operation)
    if (entity) {
      assert.equal(event.workspaceId, entity.workspace_id)
      assert.equal(event.aggregateId, entity.id)
    }
  }
  for (const channel of ['webhook', 'wecom']) {
    assert.deepEqual(rows.filter(d => d.channel === channel).map(d => d.operation).sort(),
      ['affiliate.withdraw', 'auth.register', 'auth.register', 'order.paid', 'order.refunded', 'submission.create', 'ticket.open'])
  }
  assert.ok(!('events' in (await state(buyer.headers)).data))
})

test('文章首屏元数据和正文转义用户内容', { skip: !enabled('content') }, async () => {
  const { db, store, register } = await fixture()
  const owner = await register()
  const { renderPage } = await import('./seo.ts')
  const body = '</noscript><script>bad()</script> & "$&"'
  await write(store, async () => {}, s => s.domain.posts.push({
    id: 'post', userId: owner.user.id, createdAt: 1, updatedAt: 1, title: '标题<script>', slug: 'post', body,
  }))
  const template = '<title>title</title><meta name="description" content="x"><body></body>'
  const html = await renderPage(template, new URL(origin + '/blog/post'), db, { TENON_SANDBOX: 'true' })
  assert(!html.includes('<script>'))
  assert(html.includes('标题&lt;script&gt;'))
  assert(html.includes('&lt;/noscript&gt;'))
  assert(html.includes('og:type" content="article'))
})

test('Agent 报价预览、审批变价回滚与重提', { skip: !enabled('agents') || !enabled('billing') }, async () => {
  const { register, execute, store } = await fixture()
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
  const { register, execute } = await fixture()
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
  const { execute, register } = await fixture()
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

test('运营权限组隔离、并发版本、独立工单与文章权限、账户停用清理',
  { skip: !enabled('support') || !enabled('content') }, async () => {
    const { register, execute, store } = await fixture()
    const owner = await register()
    const staff = await register(other)
    const account = staff.user.id
    const manage = (op: string, data: object) => execute('actions/role.' + op, data, owner.headers)
    const request = (op: string, args = {}) => execute('actions/' + op, args, staff.headers)
    const state = async () => (await execute('state', undefined, staff.headers)).json()
    const ticket = await (await execute('actions/ticket.open', { subject: '申请帮助', body: '正文' }, owner.headers)).json()
    const config = { name: '客服组', scopes: ['ticket.list', 'ticket.respond', 'admin.users'] }
    assert.equal((await execute('actions/role.save', config)).status, 401)
    assert.equal((await request('role.save', config)).status, 403)
    assert.equal((await request('ticket.list')).status, 403)
    assert.deepEqual((await state()).permissions, [])
    for (const scope of ['system.pay', 'admin.read', 'user.update', 'approval.decide', 'role.save', 'billing.refund', 'credits.grant']) {
      assert.equal((await manage('save', { name: scope, scopes: [scope] })).status, 400)
    }
    const role = await (await manage('save', config)).json()
    assert.equal((await manage('save', config)).status, 409)
    assert.equal((await manage('assign', { ...role, userId: owner.user.id, assigned: true })).status, 403)
    const assign = () => manage('assign', { ...role, userId: account, assigned: true })
    const results = await Promise.all([assign(), assign()])
    assert.deepEqual(results.map(r => r.status).sort(), [200, 409])
    const next = await results.find(r => r.status === 200)!.json()
    const summary = (await (await execute('state', undefined, owner.headers)).json()).admin
    assert.equal(summary.roles[0].memberCount, 1)
    assert(!('memberIds' in summary.roles[0]))
    const roster = await (await execute('actions/admin.accounts', { roleId: role.id }, owner.headers)).json()
    assert.equal(roster.total, 1)
    assert.equal(roster.items[0].id, account)
    assert(roster.items[0].member)
    const staffView = await state()
    assert.equal(staffView.user.role, 'user')
    assert.equal(staffView.admin, undefined)
    assert.equal(staffView.data.admin, undefined)
    assert.deepEqual(staffView.data.tickets, [])
    assert.deepEqual(staffView.permissions.sort(), config.scopes.sort())
    assert.equal((await request('admin.read')).status, 403)
    for (const op of restrictedLists) {
      assert.equal((await request(op)).status, 403)
      assert.equal((await manage('save', { name: op, scopes: [op] })).status, 400)
    }
    const page = await (await request('admin.users')).json()
    assert.ok(!JSON.stringify(page).includes(person.email))
    assert.equal((await request('admin.timeline', { userId: account })).status, 403)
    assert.equal((await request('role.assign', { ...next, userId: account, assigned: false })).status, 403)
    assert.equal((await request('ticket.reply', { ...ticket, body: '绕过权限' })).status, 404)
    const cases = await (await request('ticket.list', { query: '帮助', status: 'open' })).json()
    assert.equal(cases.items[0].messages[0].body, '正文')
    assert(!('email' in cases.items[0]))
    assert.equal((await (await request('ticket.list', { query: person.email })).json()).total, 0)
    assert.equal((await request('ticket.respond', { ...ticket, body: '已回复' })).status, 200)
    assert.equal((await request('ticket.resolve', ticket)).status, 403)
    const post = { title: '文章', slug: 'intro', body: '正文' }
    assert.equal((await request('post.publish', post)).status, 403)
    const edit = await manage('save', { ...next, name: config.name, scopes: ['post.publish', 'ticket.resolve'] })
    assert.equal(edit.status, 200)
    assert.equal((await request('ticket.list')).status, 403)
    assert.equal((await request('ticket.resolve', ticket)).status, 200)
    assert.equal((await request('ticket.resolve', ticket)).status, 409)
    const article = await (await request('post.publish', post)).json()
    assert.ok(article.id)
    assert.equal((await request('post.remove', article)).status, 403)
    assert.equal((await execute('actions/user.update', { id: account, disabled: true }, owner.headers)).status, 200)
    const saved = await read(store)
    assert.deepEqual(saved.roles[0].memberIds, [])
    assert.ok(saved.audit.some(a => a.operation === 'role.assign' && a.roleChange?.userId === account))
    assert.equal((await request('post.publish', post)).status, 401)
  })

test('Agent 范围与运营权限取交集，审批执行重验，撤销后重新授予不会复活旧令牌',
  { skip: !enabled('agents') || !enabled('content') || !enabled('billing') }, async () => {
    const { register, execute, store } = await fixture()
    const owner = await register()
    const staff = await register(other)
    const manage = async (op: string, data: object) => {
      const response = await execute('actions/role.' + op, data, owner.headers)
      assert.equal(response.status, 200)
      return response.json()
    }
    const assign = (role: object, assigned = true) =>
      manage('assign', { ...role, userId: staff.user.id, assigned })
    const create = (scopes: string[]) => execute('actions/agent.create', { name: '运营助手', scopes }, staff.headers)
    const scopes = ['post.publish', 'billing.orders']
    assert.equal((await create(scopes)).status, 400)
    const readOnly = await (await create(['workspace.read'])).json()
    const group = await assign(await manage('save', { name: '运营', scopes }))
    const overlap = await assign(await manage('save', { name: '财务', scopes: ['billing.orders'] }))
    assert.equal((await create([...scopes, 'billing.refund'])).status, 400)
    const agent = { authorization: 'Bearer ' + (await (await create(scopes)).json()).token }
    const narrow = { authorization: 'Bearer ' + (await (await create(['post.publish'])).json()).token }
    const call = async (method: string, params = {}) => (await (await execute('mcp',
      { jsonrpc: '2.0', id: 1, method, params }, agent)).json()).result
    const list = async () => (await call('tools/list')).tools.map((x: { name: string }) => x.name).sort()
    assert.deepEqual(await list(), [...scopes].sort())
    assert.deepEqual(await (await execute('operations', undefined, agent)).json().then(ops =>
      ops.map((v: { name: string }) => v.name).sort()), [...scopes].sort())
    assert.equal((await execute('actions/billing.orders', {}, { authorization: 'Bearer ' + readOnly.token })).status, 403)
    assert.equal((await execute('actions/role.revoke', group, agent)).status, 403)
    assert.equal((await call('tools/call', { name: 'admin.read', arguments: {} })).isError, true)
    const post = { title: '发布', body: '正文', slug: 'first' }
    const request = await call('tools/call', { name: 'post.publish', arguments: post })
    assert.equal(request.structuredContent.status, 'pending')
    const approve = (id: string) => execute('actions/approval.decide', { id, approve: true }, owner.headers)
    assert.equal((await read(store)).domain.posts.length, 0)
    assert.equal((await approve(request.structuredContent.approvalId)).status, 200)
    assert.equal((await read(store)).domain.posts.length, 1)
    const waiting = await (await execute('actions/post.publish', { ...post, slug: 'second' }, agent)).json()
    const reduced = await assign(group, false)
    assert.deepEqual(await list(), ['billing.orders'])
    assert.equal((await execute('operations', undefined, narrow)).status, 401)
    assert.equal((await execute('actions/post.publish', post, agent)).status, 403)
    assert.equal((await read(store)).approvals[0].status, 'rejected')
    const restored = await assign(reduced)
    assert.deepEqual(await list(), ['billing.orders'])
    assert.equal((await approve(waiting.approvalId)).status, 409)
    assert.equal((await read(store)).domain.posts.length, 1)
    await manage('revoke', overlap)
    assert.deepEqual(await list(), ['billing.orders'])
    await manage('revoke', restored)
    assert.equal((await execute('operations', undefined, agent)).status, 401)
    assert.equal((await execute('actions/billing.orders', {}, staff.headers)).status, 403)
    assert.deepEqual((await read(store)).roles, [])
  })

test('关系存储仅保留改密慢哈希，幂等重试不重复执行', async t => {
  const { db, execute, register } = await fixture()
  t.after(() => db.close())
  const account = await register()
  const headers = { ...account.headers, 'idempotency-key': 'rotate-password' }
  const input = { password: person.password, newPassword: crypto.randomUUID() }
  for (let i = 0; i < 2; i++) assert.equal((await execute('actions/account.password', input, headers)).status, 200)
  assert.equal((await execute('actions/account.password', { ...input, newPassword: crypto.randomUUID() }, headers)).status, 409)
  const rows = await snapshot(db)
  assert.equal(rows.idempotency_receipts.length, 1)
  assert.match(String(rows.idempotency_receipts[0].hash), /^v1\$[a-f0-9]{64}\$[a-f0-9]{64}$/)
  assert.equal(rows.verification_codes.length, 0)
  assert(!JSON.stringify(rows).includes(input.newPassword))
})

test('生产超时只释放一次，过期批次不再返还，其他工作区不受影响', async t => {
  const { db, register, execute } = await fixture({ OPENAI_API_KEY: 'fake' })
  t.after(() => db.close())
  const owner = await register()
  const member = await register(other)
  for (const { headers } of [owner, member]) {
    const response = await execute('actions/ai.create', { kind: 'text', prompt: '超时检查' }, headers)
    assert.equal(response.status, 200)
  }
  const id = owner.user.id
  await db.atomic([
    { query: sql`UPDATE tasks SET created_at=1 WHERE user_id=${id}`, expected: 1 },
    { query: sql`UPDATE credit_batches SET expires_at=2 WHERE user_id=${id}`, expected: 1 },
  ])
  await Promise.all([maintain(db), maintain(db)])
  const rows = await snapshot(db)
  assert.equal(rows.tasks.find(r => r.user_id === id)?.status, 'failed')
  assert.equal(rows.tasks.find(r => r.user_id !== id)?.status, 'pending')
  assert.equal(rows.credit_ledger.filter(r => r.type === 'release').length, 1)
  assert.equal(rows.credit_ledger.find(r => r.type === 'release')?.amount, 0)
  assert.equal(rows.credit_ledger.find(r => r.type === 'expire')?.amount, -29)
  for (const row of [...rows.credit_ledger, ...rows.tasks, ...rows.inbox_messages, ...rows.timeline_events])
    assert.equal(rows.workspaces.find(w => w.id === row.workspace_id)?.owner_user_id, row.user_id)
})

const restrictedLists = ['submission.list', 'affiliate.withdrawals', 'redeem.list', 'approval.list',
  'audit.list', 'delivery.list', 'agent.list', 'admin.accounts', 'admin.activity', 'admin.roles', 'billing.plans']

test('管理列表独立授权、分页、搜索转义和敏感列隔离', {
  skip: !enabled('agents') || !enabled('billing') || !enabled('affiliate') || !enabled('showcase'),
}, async t => {
  const { db, register, execute } = await fixture()
  t.after(() => db.close())
  const owner = await register(), member = await register(other)
  const list = async (op: string, args = {}, headers = owner.headers) => {
    const res = await execute('actions/' + op, args, headers)
    assert.equal(res.status, 200, op)
    return res.json()
  }
  const { token } = await list('agent.create', { name: '查询组', scopes: ['agent.list'] })
  const machine = { authorization: 'Bearer ' + token }
  for (const op of restrictedLists) {
    assert.equal((await execute('actions/' + op, {})).status, 401, op)
    assert.equal((await execute('actions/' + op, {}, member.headers)).status, 403, op)
    assert.equal((await execute('actions/' + op, {}, machine)).status, op === 'agent.list' ? 200 : 403, op)
    assert.equal((await execute('actions/' + op, { limit: 101 }, owner.headers)).status, 400, op)
    const page = await list(op, { limit: 1 })
    assert.equal(page.items.length, Math.min(1, page.total))
  }
  const { codes } = await list('redeem.create', { limit: 3, amount: 15, days: 1, count: 12 })
  const first = await list('redeem.list', { limit: 7 })
  const second = await list('redeem.list', { limit: 7, offset: 7 })
  assert.equal(first.total, 12)
  assert.equal(second.total, 12)
  assert.deepEqual([first.items.length, second.items.length], [7, 5])
  assert.deepEqual([...first.items, ...second.items].map(v => v.code).sort(), codes.sort())
  assert.equal((await list('redeem.list', { query: codes[0].toLowerCase() })).items[0].limit, 3)
  assert.equal((await list('redeem.list', { query: '%' })).total, 0)
  const agents = await list('agent.list', { status: 'active' }, machine)
  assert.equal(agents.total, 1)
  for (const key of ['digest', 'token', 'email']) assert(!(key in agents.items[0]))
  assert.equal((await list('agent.list', { status: 'revoked' })).total, 0)
  await write(db, async () => {}, s => {
    for (const status of ['pending', 'failed', 'sent'] as const) s.deliveries.push({
      id: crypto.randomUUID(), operation: 'auth.register', channel: 'local', attempts: 1, nextAt: 0, status,
      lease: 'private', createdAt: Date.now(),
    })
  })
  const deliveries = await list('delivery.list', { query: 'LOCAL', status: 'failed' })
  assert.equal(deliveries.total, 1)
  assert(!('lease' in deliveries.items[0]) && !('payload' in deliveries.items[0]))
  const state = await (await execute('state', undefined, owner.headers)).json()
  assert.equal(state.data.admin.overview.deliveries, 1)
  assert.equal(state.agents.length, 1)
  assert(!JSON.stringify(state).includes(codes[0]))
  assert.deepEqual(Object.keys(state.data.admin).sort(), ['funnel', 'overview', 'plans'])
  assert.deepEqual(Object.keys(state.admin).sort(), ['roleScopes', 'roles', 'services'])
})

test('截取个人历史后仍按所有记录计算余额、预占、返佣和七日趋势', {
  skip: !enabled('ai') || !enabled('billing') || !enabled('affiliate'),
}, async t => {
  const { db, register, execute } = await fixture()
  t.after(() => db.close())
  const owner = await register(), member = await register(other)
  const userId = member.user.id
  const now = Date.now()
  await write(db, async () => {}, s => {
    const d = s.domain
    for (let i = 0; i < 110; i++) {
      const item = { id: String(i), userId, createdAt: now - i }
      d.ledger.push({ ...item, amount: 1, type: 'grant', reason: '测试', sourceId: item.id })
      d.batches.push({ ...item, id: 'batch-' + i, remaining: 1, spent: 0, expiresAt: i === 109 ? now - 1 : undefined })
      d.timeline.push({ ...item, body: '事件' })
      d.withdrawals.push({ ...item, amount: 10, status: 'rejected', account: '账户' })
      d.tickets.push({ ...item, subject: '主题', status: 'open', messages: Array.from({ length: i === 0 || i === 109 ? 55 : 1 },
        (_, j) => ({ userId, body: '消息' + j, createdAt: now + j })) })
      d.outbox.push({ ...item, read: false, title: '通知', body: '内容' })
      d.orders.push({ ...item, planId: 'spark', credits: 0, amount: 100, interval: 'once',
        status: 'paid', paidAt: now, commission: { amount: 10, userId: owner.user.id, availableAt: now - 1 } })
      d.submissions.push({ ...item, orderId: item.id, title: '项目', body: '简介', url: 'https://example.org', status: 'pending' })
      d.tasks.push({ ...item, kind: 'image', cost: 4, prompt: '图', style: 'ink', holds: [],
        status: i === 109 ? 'pending' : 'failed' })
    }
    d.tasks.push({ ...d.tasks[0], id: 'chat', conversationId: 'thread', createdAt: now + 1 })
  })
  const data = (await (await execute('state', undefined, member.headers)).json()).data
  const keys = ['orders', 'tasks', 'notifications', 'timeline', 'ledger', 'withdrawals']
  if (enabled('showcase')) keys.push('submissions')
  if (enabled('support')) keys.push('tickets')
  for (const key of keys) {
    assert.equal(data[key].length, 20)
    assert.equal(data.hasMore[key], true)
    const op = 'actions/my.' + key
    const page = async (offset: number, limit: number) => (await execute(op, { offset, limit }, member.headers)).json()
    const first = await page(0, 100), next = await page(100, 20)
    // 注册各生成一条通知、时间线和赠送流水，未落账的到期批次再增加一条流水。
    const counts: Record<string, number> = { notifications: 111, timeline: 111, ledger: 112 }
    assert.equal(first.total, counts[key] ?? 110)
    assert.equal(next.total, first.total)
    const rows = [...first.items, ...next.items]
    assert.equal(rows.length, first.total)
    assert.equal(new Set(rows.map(r => r.id)).size, rows.length)
    assert.deepEqual(rows.slice(0, 20).map(r => r.id), data[key].map((r: { id: string }) => r.id))
    assert(rows.every(r => r.userId === userId))
    assert.deepEqual((await page(first.total, 10)).items, [])
    assert.equal((await execute(op, { userId }, owner.headers)).status, 400)
    assert.equal((await execute(op, {}, {})).status, 401)
    const others = await (await execute(op, {}, owner.headers)).json()
    assert(others.items.every((r: { userId: string }) => r.userId === owner.user.id))
    if (key === 'orders') assert(!JSON.stringify(rows).includes('commission'))
    if (key === 'ledger') assert.equal(rows.filter(r => r.type === 'expire').length, 1)
    if (key === 'tasks') assert(!rows.some(r => r.conversationId))
    if (key === 'tickets') {
      assert.equal(data.tickets[0].hasEarlier, true)
      for (const ticket of [rows[0], rows.at(-1)]) {
        assert.equal(ticket.messages.length, 55)
        assert.equal(ticket.messages[0].body, '消息0')
        assert.equal(ticket.messages.at(-1).body, '消息54')
      }
    }
  }
  assert.equal(data.balance, 139)
  assert.equal(data.reserved, 4)
  const admin = (await (await execute('state', undefined, owner.headers)).json()).data
  assert.equal(admin.affiliate.available, 1100)
  assert.deepEqual(admin.orders, [])
  assert.equal(admin.admin.overview.days.reduce((n: number, d: { orders: number }) => n + d.orders, 0), 110)
  assert.deepEqual(admin.admin.funnel, { registered: 2, generated: 0, checkout: 1, paid: 1 })
})

test('105 笔一次性订单之后仍可复用并查询原月付订单，跨用户查询返回 404', {
  skip: !enabled('billing'),
}, async t => {
  const { db, register, execute } = await fixture()
  t.after(() => db.close())
  const admin = await register(), buyer = await register(other)
  const call = async (name: string, args: object) => {
    const response = await execute('actions/' + name, args, buyer.headers)
    assert.equal(response.status, 200)
    return response.json()
  }
  const monthly = { planId: 'studio-month' }
  const first = await call('billing.checkout', monthly)
  const args = { orderId: first.orderId }
  assert.equal(first.order.id, args.orderId)
  assert.equal(first.order.amount, 1900)
  // 保证先后两批的创建时间不同，同毫秒订单由随机编号决定次序。
  await new Promise(resolve => setTimeout(resolve, 5))
  for (let i = 0; i < 105; i++) await call('billing.checkout', { planId: 'spark' })
  const { data } = await (await execute('state', undefined, buyer.headers)).json()
  assert(!data.orders.some((o: { id: string }) => o.id === first.orderId))
  assert.deepEqual(await call('billing.checkout', monthly), first)
  assert.deepEqual(await call('billing.order', args), first.order)
  const last = await call('my.orders', { offset: 105 })
  assert.equal(last.total, 106)
  assert.deepEqual(last.items, [first.order])
  assert.equal((await execute('actions/billing.order', args, admin.headers)).status, 404)
  assert.equal((await execute('actions/billing.order', args)).status, 401)
  if (enabled('agents')) {
    const { token } = await call('agent.create', { name: '核对订单', scopes: ['billing.order', 'my.orders'] })
    const agent = { authorization: 'Bearer ' + token }
    assert.deepEqual(await (await execute('actions/billing.order', args, agent)).json(), first.order)
    assert.deepEqual(await (await execute('actions/my.orders', { offset: 105 }, agent)).json(), last)
    assert.equal((await execute('actions/my.ledger', {}, agent)).status, 403)
  }
  await call('billing.pay', args)
  const paid = await call('billing.order', args)
  assert.equal(paid.status, 'paid')
  for (const key of ['reference', 'commission', 'checkout', 'invoiceId']) assert(!(key in paid))
  const renew = await call('billing.renew', {})
  assert.equal(renew.order.manualRenewal, true)
  assert.deepEqual(await call('billing.order', { orderId: renew.orderId }), renew.order)
})

test('51 篇五万字文章不进入工作区，摘要检索与全文详情独立', { skip: !enabled('content') }, async t => {
  const { db, register, execute } = await fixture()
  t.after(() => db.close())
  const admin = await register(), member = await register(other)
  const marker = '长文结尾标记'
  const body = '山'.repeat(50000 - marker.length) + marker
  for (let i = 0; i < 51; i++) {
    const result = await execute('actions/post.publish', {
      title: '作品集' + i, slug: '群山-' + i, body, category: i === 50 ? '随笔' : '设计',
    }, admin.headers)
    assert.equal(result.status, 200)
  }
  for (const [role, headers] of [['匿名', {}], ['用户', member.headers], ['管理员', admin.headers]] as const) {
    const response = await execute('state', undefined, headers)
    assert.equal(response.status, 200)
    const bytes = await response.arrayBuffer()
    t.diagnostic(role + ' /api/state ' + bytes.byteLength + ' B')
    assert(bytes.byteLength < 16 * 1024)
    assert(!('posts' in JSON.parse(new TextDecoder().decode(bytes)).data))
  }
  assert(!('posts' in await (await execute('actions/workspace.read', {}, member.headers)).json()))
  const page = await (await execute('posts?limit=100')).json()
  assert.equal(page.total, 51)
  assert.equal(page.items.length, 51)
  assert.deepEqual(page.categories.sort(), ['设计', '随笔'])
  assert(!JSON.stringify(page).includes(marker))
  for (const item of page.items) {
    assert.deepEqual(Object.keys(item).sort(), ['category', 'createdAt', 'excerpt', 'id', 'slug', 'title', 'updatedAt'])
    assert(item.excerpt.startsWith('山'))
  }
  const filter = { query: marker, category: '设计', limit: 2, offset: 49 }
  const list = await (await execute('posts?query=' + marker + '&category=设计&limit=2&offset=49')).json()
  assert.equal(list.total, 50)
  assert.equal(list.items.length, 1)
  assert.deepEqual(await (await execute('actions/post.list', filter, member.headers)).json(), list)
  const slug = '群山-0'
  const { related, ...article } = await (await execute('posts/' + encodeURIComponent(slug))).json()
  assert.equal(article.body, body)
  assert(!('userId' in article))
  assert.equal(related.length, 3)
  assert(related.every((p: typeof article) => p.category === '设计' && p.slug !== slug && !('body' in p)))
  assert.deepEqual(await (await execute('actions/post.get', { slug }, member.headers)).json(), article)
  assert.equal((await execute('posts/missing')).status, 404)
  assert.equal((await execute('posts?limit=101')).status, 400)
  assert.equal((await execute('posts?offset=-1')).status, 400)
  assert.equal((await execute('actions/post.get', { slug })).status, 401)
  if (enabled('agents')) {
    const { token } = await (await execute('actions/agent.create', {
      name: '文章阅读', scopes: ['post.get'],
    }, member.headers)).json()
    const headers = { authorization: 'Bearer ' + token }
    assert.deepEqual(await (await execute('actions/post.get', { slug }, headers)).json(), article)
    assert.equal((await execute('actions/post.list', {}, headers)).status, 403)
  }
})

test("管理员查询分权、分页与脱敏，禁止使用隐藏字段检索", async t => {
  const { ctx, run, order, generate, records } = setup()
  run(a, "system.signup")
  const paid = order()
  run(a, "billing.pay", paid)
  run(a, "ai.finish", { ...generate(), success: true })
  ctx.now++
  const refunded = order()
  run(a, "billing.pay", refunded)
  run(admin, "billing.refund", refunded)
  ctx.now++
  const pending = order()
  const db = await sqliteStore(":memory:")
  t.after(() => db.close())
  await write(db, async () => {}, s => { s.users = ctx.users; s.domain = records() })
  const lookup = (name: string, args = {}) => {
    const filter = run(admin, name, args)
    return access(db, repo => search(repo, name, filter))
  }
  for (const name of ["admin.users", "admin.timeline", "ai.tasks", "billing.orders", "billing.payments", "billing.refunds"]) {
    assert.throws(() => run(a, name, { userId: a.id }), /需要管理员权限/)
    assert.throws(() => run(null, name, { userId: a.id }), /请先登录/)
    assert.throws(() => lookup(name, { userId: a.id, limit: 101 }))
    assert.throws(() => lookup(name, { userId: a.id, offset: -1 }))
  }
  assert.equal((await lookup("admin.users", { query: "@example.org" })).total, 0)
  const person = await lookup("admin.users", { query: a.email.toUpperCase() })
  assert.equal(person.total, 1)
  assert.equal(person.items[0].maskedEmail, "a***@example.org")
  assert.ok(!("email" in person.items[0]))
  assert.equal((await lookup("admin.users", { status: "unverified" })).total, 0)
  assert.throws(() => lookup("admin.timeline"))
  assert.ok((await lookup("admin.timeline", { userId: a.id })).total > 1)
  assert.equal((await lookup("admin.timeline", { userId: b.id })).total, 0)
  const tasks = await lookup("ai.tasks", { userId: a.id, query: "IMAGE", status: "succeeded" })
  assert.equal(tasks.total, 1)
  assert.ok(!("prompt" in tasks.items[0]) && !("output" in tasks.items[0]))
  assert.equal((await lookup("ai.tasks", { query: "石榴" })).total, 0)
  const page = await lookup("billing.orders", { userId: a.id, limit: 1 })
  assert.equal(page.total, 3)
  assert.equal(page.items[0].id, pending.orderId)
  assert.equal((await lookup("billing.orders", { offset: 1, limit: 1 })).items[0].id, refunded.orderId)
  assert.equal((await lookup("billing.orders", { offset: 10 })).items.length, 0)
  assert.equal((await lookup("billing.orders", { query: "sandbox:" })).total, 0)
  const payments = await lookup("billing.payments")
  assert.equal(payments.total, 2)
  assert.equal(payments.items[0].id, refunded.orderId)
  assert.equal((await lookup("billing.payments", { status: "paid" })).total, 1)
  assert.throws(() => lookup("billing.payments", { status: "pending" }))
  assert.equal((await lookup("billing.refunds")).total, 1)
  assert.equal((await lookup("billing.refunds", { query: paid.orderId })).total, 0)
  for (const key of ["checkout", "commission", "reference", "invoiceId"]) {
    assert.ok(!payments.items.some(o => key in o))
  }
})
