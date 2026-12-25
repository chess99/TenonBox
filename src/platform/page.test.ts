import assert from 'node:assert/strict'
import test from 'node:test'
import { fixture, identityTestConfig, origin, other, person } from './fixtures.ts'
import { pageCache, loadPage } from './page.ts'

test('公开 HTML 只缓存没有身份、参数、来源或 Set-Cookie 的页面', () => {
  function policy({
    path = '/docs',
    headers = {},
    response = {},
    publicPage = true,
  }: {
    path?: string
    headers?: Record<string, string>
    response?: Record<string, string>
    publicPage?: boolean
  } = {}) {
    const output = new Headers(response)
    pageCache(new Request(origin + path, { headers }), output, publicPage)
    return output
  }
  const shared = policy({ response: { vary: 'Accept-Encoding' } })
  assert.match(shared.get('cache-control')!, /public,.*s-maxage=60/)
  for (const key of ['Accept-Encoding', 'Cookie', 'Authorization', 'Referer', 'Sec-GPC']) {
    assert.ok(shared.get('vary')!.includes(key))
  }
  for (const output of [
    policy({ path: '/docs?ref=abc' }),
    policy({ publicPage: false }),
    policy({ headers: { cookie: 'sample=1' } }),
    policy({ headers: { authorization: 'Bearer token' } }),
    policy({ headers: { referer: 'https://search.example/' } }),
    policy({ response: { 'set-cookie': 'sample=1' } }),
  ])
    assert.equal(output.get('cache-control'), 'private, no-store')
})

test('服务端和浏览器导航共用会话，只有后台概览包含统计，退出后立即失效', async (t) => {
  const env = { ...identityTestConfig, TENON_SANDBOX: 'true' }
  const { db, register, execute } = await fixture(env)
  t.after(() => db.close())
  const owner = await register()
  const reader = await register(other)
  const session = async (path: string, headers = owner.headers, section = '') => {
    const params = new URLSearchParams({ page: path, section })
    const response = await execute('session?' + params, undefined, headers)
    assert.equal(response.status, 200)
    assert.match(response.headers.get('cache-control')!, /no-store/)
    return response.json()
  }
  const first = await loadPage(db, env, new Request(origin + '/zh/account', { headers: owner.headers }), '/zh/account')
  assert.equal(first.user?.email, person.email)
  assert.equal(first.page.info.zh, true)
  const account = await session('/zh/account')
  assert.deepEqual(first.user, account.user)
  assert.equal(account.account.hasPassword, true)
  assert.equal(account.admin, undefined)
  assert.equal(account.data.admin?.overview, undefined)
  const privatePage = await session('/admin', owner.headers, 'users')
  assert.ok(privatePage.admin)
  assert.equal(privatePage.data.admin?.overview, undefined)
  assert.equal(privatePage.data.admin?.funnel, undefined)
  const dashboard = await session('/admin')
  assert.ok(dashboard.data.admin.overview)
  assert.equal(dashboard.data.admin.funnel.registered, 2)
  assert.equal((await session('/admin', reader.headers)).admin, undefined)
  assert.equal((await session('/admin', reader.headers)).data.admin, undefined)
  assert.equal((await execute('auth/logout', {}, owner.headers)).status, 200)
  assert.equal((await session('/zh/account')).user, null)
  for (const page of ['//example.invalid', '/docs?token=test', '/a#b', '/a\\b']) {
    assert.equal((await execute('session?' + new URLSearchParams({ page }))).status, 400)
  }
})
