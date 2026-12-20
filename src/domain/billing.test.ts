import assert from "node:assert/strict"
import test from "node:test"
import { a, b, admin, start, setup } from "./fixtures.ts"
import type { User } from "./index.ts"
import { builtins } from "./fulfillment.modules.ts"
import { confirmStripeRefund } from "./commerce.ts"
import { day } from "./model.ts"
import { registerFulfillment } from "./fulfillment.ts"
import { enabled } from "../product.ts"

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

test("新增付费兑换码与默认履约一起提交、回滚，重放不重复执行", { skip: !enabled("billing") }, t => {
  const { run, order, state, records } = setup()
  const item = order("studio-month")
  const payment = { ...item, reference: "receipt", currency: "USD", amount: 1900 }
  let fail = true
  const remove = registerFulfillment({
    id: "bonus-code",
    paid(s, order) {
      assert.equal(s.batches[0].expiresAt, order.periodEnd)
      s.codes.push({ code: order.id, amount: 10, limit: 1, expiresAt: order.periodEnd!, usedBy: [] })
      if (fail) throw Error("发码失败")
    },
    refunded(s, order) {
      assert.equal(s.codes.pop()?.code, order.id)
      if (fail) throw Error("撤码失败")
    },
  })
  t.after(remove)
  assert.throws(() => run(null, "system.pay", payment), /发码失败/)
  assert.equal(state().orders[0].status, "pending")
  assert.equal(state().subscription, null)
  assert.equal(state().balance, 0)
  assert.deepEqual(records().codes, [])
  assert.deepEqual(records().events, [])
  fail = false
  run(null, "system.pay", payment)
  run(null, "system.pay", payment)
  assert.equal(records().codes.length, 1)
  assert.equal(state().balance, 300)
  fail = true
  assert.throws(() => run(null, "system.refund", item), /撤码失败/)
  assert.equal(records().codes.length, 1)
  assert.equal(state().orders[0].status, "paid")
  assert.equal(state().balance, 300)
  const paid = { eventType: "order.paid", userId: a.id, aggregateId: item.orderId, occurredAt: start,
    facts: { actorId: a.id, actorRole: "customer", amount: 1900, currency: "USD" } }
  assert.deepEqual(records().events, [paid])
  fail = false
  run(null, "system.refund", item)
  run(null, "system.refund", item)
  assert.deepEqual(records().codes, [])
  assert.equal(state().balance, 0)
  assert.deepEqual(records().events, [paid, { ...paid, eventType: "order.refunded" }])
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
  assert.deepEqual(state().orders[0], detail)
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

test("兑换码不可重复领取或超额使用", { skip: !enabled("billing") }, () => {
  const { run } = setup()
  const code = run(admin, "redeem.create", { amount: 5, days: 2, limit: 1 })
  run(a, "credits.redeem", code)
  assert.throws(() => run(a, "credits.redeem", code))
  assert.throws(() => run(b, "credits.redeem", code))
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
  assert.equal(state().plans[0].cnyPrice, 6200)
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
  assert.equal(state().plans.find(x => x.id === plan.id), undefined)
  assert.equal(state(admin).admin!.plans.find(x => x.id === plan.id)?.enabled, false)
  assert.throws(() => run(b, "billing.checkout", { planId: plan.id }))
  run(a, "billing.pay", { orderId: order.orderId })
  assert.equal(state().balance, 77)
  assert.equal(state().orders[0].amount, 1099)
  assert.throws(() => run(a, "billing.renew"))
  run(admin, "billing.settings", { signupCredits: 5, signupDays: 2, submissionPrice: 890 })
  run(b, "system.signup")
  assert.equal(state(b).balance, 5)
  ctx.now += 2 * day
  assert.equal(state(b).balance, 0)
  if (!enabled("showcase")) return
  run(b, "submission.create", { title: "甲", body: "乙", url: "https://example.org" })
  assert.equal(state(b).orders[0].amount, 890)
})

test("会员批次快照、兑换时限、失效边界和不影响付费会员", { skip: !enabled("billing") }, () => {
  const { run, state, ctx, order } = setup()
  run(a, "billing.pay", order("studio-year"))
  const paid = state().subscription
  const planId = "studio-month"
  const input = { planId, memberDays: 2, limit: 2, count: 3, days: 1 }
  assert.throws(() => run(admin, "redeem.create", { ...input, count: 101 }))
  assert.throws(() => run(admin, "redeem.create", { ...input, amount: 1000 }))
  assert.throws(() => run(admin, "redeem.create", { ...input, planId: "spark" }))
  assert.throws(() => run(a, "billing.gift", { userId: a.id, planId, memberDays: 3 }))
  run(admin, "billing.gift", { userId: a.id, planId, memberDays: 1 })
  const codes = run(admin, "redeem.create", input).codes as unknown as string[]
  assert.equal(new Set(codes).size, 3)
  run(admin, "billing.plan", { id: planId, name: "停卖", credits: 500, price: 700, interval: "month", enabled: false })
  const redeem = (who: User, code: string) => run(who, "credits.redeem", { code })
  redeem(a, codes[0])
  redeem(b, codes[0])
  assert.throws(() => redeem(a, codes[0]))
  assert.throws(() => redeem(admin, codes[0]))
  assert.throws(() => run(admin, "billing.gift", { planId: "studio-year", memberDays: 2, userId: a.id }))
  assert.equal(state().membership?.expiresAt, start + 3 * day)
  assert.equal(state().balance, 4200)
  assert.deepEqual(state().subscription, paid)
  assert.equal(state().orders.length, 1)
  ctx.now += day
  assert.throws(() => redeem(b, codes[1]))
  assert.equal(state().balance, 3900)
  ctx.now += day
  assert.equal(state(b).balance, 0)
  assert.equal(state(b).membership?.status, "expired")
  ctx.now += day
  assert.equal(state().balance, 3600)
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
