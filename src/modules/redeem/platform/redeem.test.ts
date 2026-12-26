import assert from 'node:assert/strict'
import test from 'node:test'
import { sql } from 'drizzle-orm'
import { fixture, other } from '../../../platform/fixtures.ts'
import { enabled, product } from '../../../product.ts'

test('兑换批次预览只返回安全额度、上限不按去重账户折减', { skip: !enabled('redeem') }, async t => {
  const { db, register, execute } = await fixture()
  t.after(() => db.close())
  const admin = await register(), args = { amount: 20, count: 10, limit: 50, days: 1 }
  const call = (x: object, preview = false) => execute('actions/redeem.create', x, { ...admin.headers, ...(preview && { 'x-preview': 'true' }) })
  const preview = await (await call(args, true)).json()
  assert.deepEqual(preview.result, {})
  assert.deepEqual(preview.quote.gross, { claims: 500, credits: 10000, memberDays: 0, cap: 1000000, daysCap: 36500 })
  assert.equal((await call({ ...args, amount: 2001 })).status, 400)
  assert.equal((await call({ ...args, expectedCredits: 21 })).status, 409)
  assert.equal((await call({ planId: 'studio-month', memberDays: 367, count: 100, limit: 1, days: 5 })).status, 400)
  const rows = await db.unit(tx => tx.rows(sql`SELECT count(*) AS n FROM redeem_codes`))
  assert.equal(rows[0].n, 0)
})

test('关闭兑换后保留已发放的余额和会员，禁止领取、发码及查询', async t => {
  const features = product.features
  product.features = ['billing','redeem']
  t.after(() => { product.features = features })
  const { db, execute, register } = await fixture()
  t.after(() => db.close())
  const admin = await register(), user = await register(other)
  const call = (name:string, data:object, headers=admin.headers) => execute('actions/'+name, data, headers)
  const { code } = await (await call('redeem.create', {limit:1, days:5, memberDays:7, planId:'studio-month'})).json()
  assert.equal((await call('credits.redeem',{code},user.headers)).status,200)
  const view = async () => (await (await execute('state',undefined,user.headers)).json()).data
  const before = await view()
  assert.equal(before.membership.source,'code')
  product.features = ['billing']
  const after = await view()
  assert.equal(after.balance,before.balance)
  assert.equal(after.membership.expiresAt,before.membership.expiresAt)
  for (const name of ['redeem.create','redeem.list','credits.redeem']) {
    assert.equal((await call(name,{code})).status,403, name)
  }
  const schema = await (await execute('openapi.json')).json()
  assert(!Object.keys(schema.paths).some(name => name.includes('redeem')))
  product.features = ['billing','redeem']
  assert.equal((await call('credits.redeem',{code},user.headers)).status,409)
})
