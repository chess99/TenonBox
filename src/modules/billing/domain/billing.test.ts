import { validateDomainModules } from '../../../domain/module.ts'
import assert from "node:assert/strict"
import test from "node:test"
import { a, b, admin, start, setup } from "../../../domain/fixtures.ts"
import { builtins } from "./fulfillment.modules.ts"
import { confirmProviderRefund, confirmStripeRefund } from "./commerce.ts"
import { day } from "../../../domain/model.ts"
import { registerFulfillment } from "./fulfillment.ts"
import { enabled } from "../../../product.ts"

test("订阅赠送仍须按天，普通单次商品不能赠送永久权益", { skip: !enabled("billing") }, () => {
  const { run, state } = setup()
  const gift = { userId: a.id, planId: "studio-month" }
  assert.throws(() => run(admin, "billing.gift", gift))
  for (const planId of ["studio-month", "studio-year", "spark"])
    assert.throws(() => run(admin, "billing.gift", { ...gift, planId, lifetime: true }))
  run(admin, "billing.gift", { ...gift, memberDays: 7 })
  assert.equal(state().membership?.expiresAt, start + 7 * day)
})

test("服务端定价、凭证唯一、跨账户和生产环境限制", { skip: !enabled("billing") }, () => {
  const { ctx, run, state, order, generate } = setup()
  assert.throws(() => run(a, "billing.checkout", { amount: 1, planId: "spark" }))
  const first = order()
  assert.throws(() => run(b, "billing.pay", first))
  assert.throws(() => run(a, "billing.refund", first))
  ctx.sandbox = false
  if (enabled("ai")) assert.throws(() => generate())
  assert.throws(() => run(a, "billing.pay", first))
  const payment = { ...first, reference: "ABC", currency: "USD", amount: 900 }
  assert.throws(() => run(a, "system.pay", payment))
  assert.throws(() => run(null, "system.pay", { ...payment, amount: 899 }))
  run(null, "system.pay", payment)
  run(null, "system.pay", payment)
  assert.throws(() => run(null, "system.pay", { ...payment, ...order() }))
  assert.equal(state().balance, 100)
  run(null, "system.refund", first)
  run(null, "system.refund", first)
  run(null, "system.pay", payment)
  assert.equal(state().balance, 0)
})

test("复用订单、工作区及单笔查询都排除支付会话和内部字段", { skip: !enabled("billing") }, () => {
  const { run, order, records, state } = setup()
  const args = order("studio-month")
  Object.assign(records().orders[0], {
    checkout: { provider: "test", key: "secret", automatic: false, startedAt: start },
    reference: "secret", invoiceId: "secret", commission: { userId: b.id, amount: 10 },
  })
  const detail = run(a, "billing.order", args)
  assert.equal(detail.paymentProvider, "test")
  assert.deepEqual(run(a, "billing.checkout", { planId: "studio-month" }).order, detail)
  assert.deepEqual(state().orders![0], detail)
  assert(!JSON.stringify(detail).includes("secret"))
  assert(!("commission" in detail))
  assert.throws(() => run(b, "billing.order", args), { status: 404 })
})

test("闰年自然月、提前续费去重、取消和续费退款", { skip: !enabled("billing") }, () => {
  const { ctx, run, state, order } = setup()
  run(a, "billing.pay", order("studio-month"))
  assert.equal(state().subscription?.expiresAt, Date.UTC(2028, 1, 29))
  run(a, "billing.cancel")
  assert.equal(state().subscription?.status, "canceled")
  const renewal = run(a, "billing.renew")
  assert.deepEqual(run(a, "billing.renew"), renewal)
  assert.deepEqual(renewal.order, run(a, "billing.order", { orderId: renewal.orderId }))
  run(a, "billing.pay", { orderId: renewal.orderId })
  assert.throws(() => run(a, "billing.renew"))
  assert.equal(state().subscription?.expiresAt, Date.UTC(2028, 2, 31))
  run(admin, "billing.refund", { orderId: renewal.orderId })
  ctx.now = Date.UTC(2028, 1, 29)
  assert.equal(state().subscription?.status, "expired")
  assert.equal(state().balance, 0)
})

test("付款筛选会规范查询词并校验状态", { skip: !enabled("billing") }, () => {
  const { run } = setup()
  const filter = { query: "  alice  ", limit: 100, offset: 0, status: "paid" }
  assert.deepEqual(run(admin, "billing.payments", filter), { ...filter, query: "alice" })
  assert.throws(() => run(admin, "billing.payments", { status: "pending" }))
})

test("商品目录独立报价，服务端防改价、待付款快照、停卖与旧订单兼容", { skip: !enabled("billing") }, () => {
  const { run, state, ctx } = setup()
  ctx.providers = { images: false, models: [], cnyPrices: { spark: 6200 } }
  assert.equal(state().plans![0].cnyPrice, 6200)
  const plan = { id: "new-month", name: "标准", interval: "month", enabled: true,
    credits: 77, price: 1099, cnyPrice: 6900 }
  assert.throws(() => run(a, "billing.plan", plan))
  assert.throws(() => run(admin, "billing.plan", { ...plan, id: "submission" }))
  assert.throws(() => run(admin, "billing.plan", { ...plan, price: -1 }))
  run(admin, "billing.plan", plan)
  const params = { planId: plan.id, expectedPrice: 1099, expectedCredits: 77, expectedCnyPrice: 6900 }
  assert.throws(() => run(a, "billing.checkout", { ...params, expectedPrice: 1 }))
  assert.throws(() => run(a, "billing.checkout", { ...params, expectedCredits: 1 }))
  assert.throws(() => run(a, "billing.checkout", { ...params, expectedCnyPrice: 1 }))
  const order = run(a, "billing.checkout", params)
  run(admin, "billing.plan", { ...plan, price: 899, credits: 55 })
  assert.throws(() => run(a, "billing.checkout", { planId: plan.id, expectedPrice: 899 }))
  assert.throws(() => run(admin, "billing.plan", { ...plan, interval: "once" }))
  run(admin, "billing.plan", { ...plan, enabled: false })
  assert.equal(state().plans!.find(x => x.id === plan.id), undefined)
  assert.equal(state(admin).admin!.plans!.find(x => x.id === plan.id)?.enabled, false)
  assert.throws(() => run(b, "billing.checkout", { planId: plan.id }))
  run(a, "billing.pay", { orderId: order.orderId })
  assert.equal(state().balance, 77)
  assert.equal(state().orders![0].amount, 1099)
  assert.throws(() => run(a, "billing.renew"))
  run(admin, "billing.settings", { signupCredits: 5, signupDays: 2 })
  run(b, "system.signup")
  assert.equal(state(b).balance, 5)
  ctx.now += 2 * day
  assert.equal(state(b).balance, 0)

})

test("按模块装配履约，订阅先于积分，投稿和佣金可各自关闭", { skip: !enabled("billing") }, () => {
  const ids = (...features: string[]) => builtins(key => features.includes(key)).map(h => h.id)
  assert.deepEqual(ids(), [])
  assert.deepEqual(ids("billing"), ["subscription", "credits"])
  if (enabled("showcase")) assert.deepEqual(ids("billing", "showcase"), ["subscription", "credits", "submission"])
  if (enabled("affiliate")) assert.deepEqual(ids("billing", "affiliate"), ["subscription", "credits", "commission"])
})

test("Stripe 退款只收回来源批次的剩余积分，已消费、在途任务和其他批次独立", {
  skip: !enabled("billing") || !enabled("ai"),
}, () => {
  const { ctx, order, run, records, generate, state } = setup()
  const paid = order()
  run(a, "billing.pay", paid)
  const job = generate(), held = generate()
  run(a, "ai.finish", { taskId: job.taskId, success: true })
  run(a, "billing.pay", order())
  const original = records().orders.find(o => o.id === paid.orderId)!
  original.stripeRefund = { revision: 1, account: "acct_fake", charge: "ch_fake", checkedAt: ctx.now, state: "succeeded" }
  confirmStripeRefund(records(), original, ctx.now)
  assert.equal(original.stripeRefund.effects?.credits, 92)
  assert.equal(state().balance, 100)
  assert.equal(state().reserved, 4)
  run(a, "ai.finish", { taskId: held.taskId, success: false })
  assert.equal(state().balance, 100)
  assert.equal(state().reserved, 0)
})

for (const provider of ["creem", "paypal", "alipay", "wechat"]) {
  test(provider + " confirmed refund only recovers available order credits", {
    skip: !enabled("billing") || !enabled("ai"),
  }, () => {
    const { ctx, order, run, records, generate, state } = setup()
    const paid = order()
    run(a, "billing.pay", paid)
    const finished = generate(), failing = generate(), succeeding = generate()
    run(a, "ai.finish", { taskId: finished.taskId, success: true })
    run(a, "billing.pay", order())
    const original = records().orders.find(o => o.id === paid.orderId)!
    original.checkout = { provider, key: "fixture", automatic: false, startedAt: ctx.now,
      refund: { revision: 1, account: "fixture", charge: "fixture", gross: original.amount,
        checkedAt: ctx.now, state: "succeeded" } }
    const proof = original.checkout.refund!
    confirmProviderRefund(records(), original, ctx.now, proof)
    assert.equal(original.status, "refunded")
    assert.equal(proof.effects?.credits, 88)
    assert.deepEqual(records().ledger.filter(e => e.sourceId === paid.orderId && e.type === "refund")
      .map(e => e.amount), [-88])
    assert.equal(state().balance, 100)
    assert.equal(state().reserved, 8)
    run(a, "ai.finish", { taskId: failing.taskId, success: false })
    run(a, "ai.finish", { taskId: succeeding.taskId, success: true })
    assert.equal(state().balance, 100)
    assert.equal(state().reserved, 0)
    const batch = records().batches.find(b => b.orderId === paid.orderId)!
    assert.equal(batch.spent, 8)
    assert.equal(batch.remaining, 0)
  })
}

test("Stripe 退款保留或重算本地账期，不修改自动续费设置；已保留账期经后续退款仍有效", {
  skip: !enabled("billing"),
}, () => {
  for (const period of ["keep","withdraw"] as const) {
    const { ctx, order, run, records, state } = setup()
    const first = order("studio-month"); run(a, "billing.pay", first)
    const next = run(a, "billing.renew", {}); run(a, "billing.pay", { orderId: next.orderId })
    const sub = records().subscriptions[0]
    sub.stripeId = "sub_example"
    const firstEnd = records().orders.find(o => o.id === first.orderId)!.periodEnd!
    const secondEnd = sub.expiresAt
    function apply(id: string, choice: "keep"|"withdraw") {
      const o = records().orders.find(row => row.id === id)!
      o.stripeRefund = { revision: 1, account: "acct_fake", charge: "ch_fake", checkedAt: ctx.now,
        request: { key: "test", actor: "operator", at: ctx.now, period: choice }, state: "succeeded" }
      confirmStripeRefund(records(), o, ctx.now)
      assert.equal(o.stripeRefund.effects?.period, choice)
    }
    apply(first.orderId, period); assert.equal(sub.expiresAt, secondEnd)
    apply(next.orderId, "withdraw")
    assert.equal(sub.expiresAt, period === "keep" ? firstEnd : sub.createdAt)
    assert.equal(state().subscription?.automatic, true)
    assert.equal(sub.canceledAt, undefined)
  }
})

test("admin deduction leaves reserved tasks untouched and cannot create debt", {
  skip: !enabled("billing") || !enabled("ai"),
}, () => {
  const { run, records, order, generate, state } = setup()
  const paid = order()
  run(a,'billing.pay',paid)
  const held = generate()
  const input={userId:a.id,amount:30,reason:'fixture'}
  assert.throws(()=>run(a,'credits.deduct',input))
  const res=run(admin,'credits.deduct',input)
  assert.equal(state().balance,66)
  assert.equal(state().reserved,4)
  assert.equal(records().ledger.find(e=>e.sourceId===res.id)?.amount,-30)
  const first = records().batches[0]
  assert.equal(first.spent,0)
  assert.throws(()=>run(admin,'credits.deduct',{...input,amount:67}))
  run(a,'ai.finish',{taskId:held.taskId,success:false})
  assert.equal(state().balance,70)
})

test('装配阶段拒绝重复的履约处理器，停用状态不释放处理器编号', {skip:!enabled('billing')}, () => {
  const handler = builtins(name => name === 'billing')[0]
  const entry = {name:'first',actions:[],queries:[],fulfillment:[handler]}
  assert.throws(() => validateDomainModules([entry,{...entry,name:'second'}]), /已注册/)
  assert.throws(() => validateDomainModules([{...entry,fulfillment:[{...handler,id:' '}]}]), /为空/)
  assert.throws(() => registerFulfillment(handler), /已注册/)
})
