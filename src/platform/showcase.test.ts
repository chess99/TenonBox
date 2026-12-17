import assert from 'node:assert/strict'
import { test } from 'node:test'
import { enabled } from '../product.ts'
import { write } from './db/select.ts'
import { fixture, origin, other } from './fixtures.ts'
import { publicPageData } from './seo.ts'

test('51 份长投稿按页公开，首屏只带本人投稿摘要', { skip: !enabled('showcase') }, async t => {
  const env = { TENON_SANDBOX: 'true' }
  const { db, register, execute } = await fixture(env)
  t.after(() => db.close())
  const admin = await register(), member = await register(other)
  const marker = '长简介末尾'
  const body = '山'.repeat(3950 - marker.length) + marker
  await write(db, async () => {}, s => {
    s.domain.settings = { signupCredits: 17, signupDays: 7, submissionPrice: 820 }
    for (let i = 0; i < 51; i++) {
      const id = String(i).padStart(2, '0')
      const item = { id, userId: member.user.id, createdAt: Math.floor(i / 2) + 1 }
      s.domain.orders.push({ ...item, planId: 'submission', interval: 'once', amount: 500, credits: 0, status: 'paid' })
      s.domain.submissions.push({ ...item, orderId: id, title: '版画 ' + id, url: 'https://example.org/' + id,
        status: 'approved', body: i === 0 ? body + ' Ink!%_' : body })
    }
  })
  for (const [role, headers, max] of [['访客', {}, 16], ['投稿人', member.headers, 32], ['管理员', admin.headers, 32]] as const) {
    const response = await execute('state', undefined, headers)
    assert.equal(response.status, 200)
    const raw = await response.text()
    t.diagnostic(role + ' /api/state ' + Buffer.byteLength(raw) + ' B')
    assert(Buffer.byteLength(raw) < max * 1024)
    assert(!raw.includes(marker))
    const { data } = JSON.parse(raw)
    assert.deepEqual(data.showcase, [])
    assert.equal(data.submissions.length, role === '投稿人' ? 20 : 0)
  }
  const history = await (await execute('actions/my.submissions', { limit: 1 }, member.headers)).json()
  assert.equal(history.items[0].body, body)
  const page = async (params = '', headers = {}) => {
    const response = await execute('showcase' + params, undefined, headers)
    assert.equal(response.status, 200)
    return response.json()
  }
  const first = await page('?limit=12&offset=0')
  assert.equal(first.total, 51)
  assert.equal(first.items.length, 12)
  assert.equal(first.items[0].id, '50')
  for (const item of first.items) assert.deepEqual(Object.keys(item).sort(), ['body', 'createdAt', 'id', 'title', 'url'])
  for (const headers of [member.headers, admin.headers, { authorization: 'Bearer anonymous' }])
    assert.deepEqual(await page('', headers), first)
  const last = await page('?offset=48')
  assert.deepEqual(last.items.map((item: { id: string }) => item.id), ['02', '01', '00'])
  for (const query of [' 版画 00 ', 'ink!%_', '%', '_', '!']) {
    assert.deepEqual(await page('?query=' + encodeURIComponent(query)), { total: 1, items: [last.items[2]] })
  }
  assert.deepEqual(await page('?query=example.org'), { total: 0, items: [] })
  for (const param of ['limit=0', 'limit=51', 'limit=1.5', 'offset=-1', 'offset=0.1', 'query=' + 'a'.repeat(255)])
    assert.equal((await execute('showcase?' + param)).status, 400)

  const ssr = (path: string) => publicPageData(new URL(path, origin), db, env)
  for (const path of ['/docs', '/pricing', '/privacy']) {
    const data = await ssr(path)
    const raw = JSON.stringify(data)
    assert(raw.length < 16 * 1024 && !raw.includes(marker), path)
    assert.equal(data.showcase, undefined)
    assert.equal(data.state.data.plans.length, path === '/pricing' ? 3 : 0)
    if (path === '/pricing') assert.equal(data.state.data.signupCredits, 17)
  }
  const explore = await ssr('/showcase')
  assert.deepEqual(explore.showcase, first)
  assert.equal(explore.state.data.submissionPrice, 820)
  assert.deepEqual(explore.state.data.plans, [])
  assert.deepEqual(explore.state.data.showcase, [])
})
