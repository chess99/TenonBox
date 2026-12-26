import assert from 'node:assert/strict'
import { test } from 'node:test'
import { enabled } from '../../../product.ts'
import { fixture, fixtureDb, other } from '../../../platform/fixtures.ts'

const skip = !enabled('billing')
test('暂停新订单后重放原回执、旧单付款和退款不受影响，恢复后可再下单', {skip}, async t => {
  const active = await fixture()
  const {db, register} = active
  t.after(() => db.close())
  const paused = fixtureDb(db, {TENON_SANDBOX:'true', TENON_SALES_PAUSED:'true'})
  const admin = await register(), buyer = await register(other)
  const sale = {planId:'spark'}
  const original = {...buyer.headers, 'idempotency-key':crypto.randomUUID()}
  const before = await (await active.execute('state',undefined,buyer.headers)).json()
  const order = await (await active.execute('actions/billing.checkout',sale,original)).json()
  const state = async () => (await (await paused.execute('state',undefined,buyer.headers)).json())
  const check = async () => (await (await paused.execute('actions/site.health',{},admin.headers)).json()).sales
  assert.equal((await state()).providers.salesPaused,true)
  assert.equal((await check()).pendingOrders,1)
  const replay = await paused.execute('actions/billing.checkout',sale,original)
  assert.equal((await replay.json()).orderId,order.orderId)
  for (const [name,data] of [
    ['billing.checkout',sale], ['billing.renew',{}], ['billing.promoQuote',{...sale,code:'SAVE'}],
    ...(enabled('showcase') ? [['submission.create',{title:'Example',url:'https://example.org/',body:'Test'}]] : []),
  ] as [string,object][]) {
    const response = await paused.execute('actions/'+name,data,{...buyer.headers,'x-tenon-language':'en'})
    assert.equal(response.status,409,name)
    assert.match((await response.json()).error,/New orders are paused/)
  }
  assert.equal((await state()).data.orders.length,1)
  assert.equal((await paused.execute('actions/site.health',{},buyer.headers)).status,403)
  const input = {orderId:order.orderId}
  assert.equal((await paused.execute('actions/billing.pay',input,buyer.headers)).status,200)
  assert.equal((await state()).data.balance,before.data.balance + order.order.credits)
  assert.deepEqual(await check(), {pendingOrders:0,activeSubscriptions:0,refundsToReview:0,pendingTasks:0,pendingApprovals:0})
  assert.equal((await paused.execute('actions/billing.refund',input,admin.headers)).status,200)
  assert.equal((await state()).data.balance,before.data.balance)
  assert.equal((await active.execute('actions/billing.checkout',sale,buyer.headers)).status,200)
  assert.equal((await check()).pendingOrders,1)
  assert(!Object.hasOwn(await (await active.execute('actions/site.health',{},admin.headers)).json(),'sales'))
})

test('暂停期间，已提交的下单审批不可执行，管理员仍可拒绝', {skip:skip || !enabled('agents')}, async t => {
  const {db, register, execute} = await fixture()
  t.after(() => db.close())
  const admin = await register()
  const {token} = await (await execute('actions/agent.create', {name:'Purchase',scopes:['billing.checkout']},admin.headers)).json()
  const auth = {authorization:'Bearer '+token}
  const {approvalId:id} = await (await execute('actions/billing.checkout',{planId:'spark'},auth)).json()
  const paused = fixtureDb(db, {TENON_SANDBOX:'true',TENON_SALES_PAUSED:'true'})
  const health = async () => (await (await paused.execute('actions/site.health',{},admin.headers)).json()).sales
  assert.equal((await health()).pendingApprovals,1)
  assert.equal((await paused.execute('actions/billing.checkout',{planId:'spark'},{...auth,'x-preview':'true'})).status,409)
  assert.equal((await paused.execute('actions/approval.decide',{id,approve:true},admin.headers)).status,409)
  assert.equal((await health()).pendingOrders,0)
  assert.equal((await paused.execute('actions/approval.decide',{id,approve:false},admin.headers)).status,200)
  assert.equal((await health()).pendingApprovals,0)
})
