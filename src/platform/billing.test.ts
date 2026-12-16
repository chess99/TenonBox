import assert from 'node:assert/strict'
import { test } from 'node:test'
import { enabled } from '../product.ts'
import { sqliteStore } from './local.ts'
import { a, b, admin, setup } from '../domain/fixtures.ts'
import { access } from './db/repo.ts'
import { search } from './db/search.ts'
import { write } from './db/select.ts'
import { available } from './features.ts'
import { fixture, other } from './fixtures.ts'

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

test("管理员查询分权、分页与脱敏，禁止使用隐藏字段检索", async t => {
  const { ctx, run, order, generate, records } = setup()
  run(a, "system.signup")
  const paid = order()
  run(a, "billing.pay", paid)
  if (enabled("ai")) run(a, "ai.finish", { ...generate(), success: true })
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
  for (const name of ["admin.users", "admin.timeline", "ai.tasks", "billing.orders", "billing.payments", "billing.refunds"].filter(available)) {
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
  if (enabled("ai")) {
    const tasks = await lookup("ai.tasks", { userId: a.id, query: "IMAGE", status: "succeeded" })
    assert.equal(tasks.total, 1)
    assert.ok(!("prompt" in tasks.items[0]) && !("output" in tasks.items[0]))
    assert.equal((await lookup("ai.tasks", { query: "石榴" })).total, 0)
  }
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
