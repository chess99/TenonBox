import assert from 'node:assert/strict'
import { test } from 'node:test'
import { accountMail } from './account-mail.ts'
import { createApi } from './api.ts'
import { write } from './db/select.ts'
import { fixture, origin, person, other } from './fixtures.ts'
import { publicPageData } from './seo.ts'
import { sql } from 'drizzle-orm'

const configured = { APP_URL: origin, EMAIL_FROM: 'Test Site <test@example.org>', RESEND_API_KEY: 'fake-key-123' }
const unavailable = { ...configured, RESEND_API_KEY: '' }

test('account mail checks configuration locally and conservatively', () => {
  assert.equal(accountMail(configured).mode, 'configured')
  assert.equal(accountMail({ TENON_SANDBOX: 'true' }).mode, 'sandbox')
  for (const APP_URL of ['', 'garbage', 'http://example.org', 'https://example.org/sub', 'https://example.org/?', 'https://a@localhost', 'https://example.org/#']) {
    assert.equal(accountMail({ ...configured, APP_URL }).mode, 'unavailable', APP_URL)
  }
  for (const EMAIL_FROM of [' ', 'sender', 'Sender <foo@localhost>', 'a@x.test,b@y.test', 'Name\r\n <test@example.org>']) {
    assert.equal(accountMail({ ...configured, EMAIL_FROM }).mode, 'unavailable', EMAIL_FROM)
  }
  assert.equal(accountMail({ ...configured, RESEND_API_KEY: 'invalid key' }).mode, 'unavailable')
})

test('account mail changes affect issuance without invalidating existing tokens or ordinary login', async t => {
  const links: URL[] = []
  const mock = t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(url, 'https://api.resend.com/emails')
    links.push(new URL(JSON.parse(String(init.body)).text.split('\n')[1]))
    return new Response(null, { status: 202 })
  })
  const env = { ...configured, ADMIN_EMAIL: person.email }
  const { db, register, execute } = await fixture(env)
  t.after(() => db.close())
  const owner = await register()
  assert.equal(owner.previewUrl, undefined)
  assert.equal(owner.user.verified, false)
  assert.equal(owner.user.role, 'user')
  const state = await (await execute('state')).json()
  assert.equal(state.accountMail, 'configured')
  assert.ok(!JSON.stringify(state).includes(configured.RESEND_API_KEY))
  const account = await register(other)
  await execute('auth/forgot', { email: other.email })
  const off = createApi(db, { ...unavailable, ADMIN_EMAIL: person.email })
  const send = (path: string, data?: object, headers: Record<string, string> = {}) =>
    off(new Request(origin + '/api/' + path, {
      method: data ? 'POST' : 'GET', headers: { origin, 'content-type': 'application/json', ...headers },
      body: data && JSON.stringify(data),
    }))
  assert.equal((await (await send('state')).json()).accountMail, 'unavailable')
  assert.equal((await publicPageData(new URL(origin + '/login'), db, unavailable)).state.accountMail, 'unavailable')
  assert.equal((await send('auth/register', { ...person, email: 'new@example.org' })).status, 200)
  assert.deepEqual(await (await send('auth/forgot', { email: other.email })).json(), { ok: true })
  assert.deepEqual(await (await send('auth/resend', {}, owner.headers)).json(), { ok: true })
  assert.equal(mock.mock.callCount(), 3)
  const verify = { token: links[0].searchParams.get('token') }
  assert.equal((await send('auth/verify', verify)).status, 403)
  assert.equal((await send('auth/verify', verify, owner.headers)).status, 200)
  assert.equal((await send('auth/resend', {}, owner.headers)).status, 400)
  assert.equal((await (await send('state', undefined, owner.headers)).json()).user.role, 'admin')
  assert.equal((await send('auth/reset', { token: links[2].searchParams.get('token'), password: 'Changed-Password-ABC' })).status, 200)
  assert.equal((await send('auth/login', { email: other.email, password: 'Changed-Password-ABC' })).status, 200)
  assert.equal((await (await send('state', undefined, account.headers)).json()).user, null)
})

test('production forgot response is uniform for enabled, disabled, unknown and provider failures', async t => {
  let status = 202
  const mock = t.mock.method(globalThis, 'fetch', async () => {
    if (!status) throw Error('simulated network failure')
    return new Response(null, { status })
  })
  const { db, store, register, execute } = await fixture(configured)
  t.after(() => db.close())
  await register()
  const disabled = await register(other)
  await write(store, q => q.users(sql`WHERE id=${disabled.user.id}`, true), s => { s.disabled[disabled.user.id] = Date.now() })
  const forgot = async (email: string) => {
    const reply = await execute('auth/forgot', { email })
    assert.equal(reply.status, 200)
    assert.deepEqual(await reply.json(), { ok: true })
  }
  await forgot(person.email)
  status = 500
  await forgot(person.email)
  status = 0
  await forgot(person.email)
  await forgot(other.email)
  await forgot('unknown@example.org')
  assert.equal(mock.mock.callCount(), 5)
})
