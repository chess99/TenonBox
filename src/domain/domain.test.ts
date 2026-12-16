import assert from "node:assert/strict"
import test from "node:test"
import type { User } from "./index.ts"
import { a, b, admin, start, setup } from "./fixtures.ts"
import { queries } from "./queries.ts"
import { builtins } from "./fulfillment.modules.ts"
import { day } from "./model.ts"
import { registerFulfillment } from "./fulfillment.ts"

test("服务端定价、凭证唯一、跨账户和生产环境限制", () => {
  const { ctx, run, state, order, generate } = setup()
  assert.throws(() => run(a, "billing.checkout", { amount: 1, planId: "spark" }))
  const first = order()
  assert.throws(() => run(b, "billing.pay", first))
  assert.throws(() => run(a, "billing.refund", first))
  ctx.sandbox = false
  assert.throws(() => generate())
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

test("新增付费兑换码与默认履约一起提交、回滚，重放不重复执行", t => {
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
  const paid = { eventType: "order.paid", userId: a.id, aggregateId: item.orderId, occurredAt: start }
  assert.deepEqual(records().events, [paid])
  fail = false
  run(null, "system.refund", item)
  run(null, "system.refund", item)
  assert.deepEqual(records().codes, [])
  assert.equal(state().balance, 0)
  assert.deepEqual(records().events, [paid, { ...paid, eventType: "order.refunded" }])
})

test("复用订单、工作区及单笔查询都排除支付会话和内部字段", () => {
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

test("闰年自然月、提前续费去重、取消和续费退款", () => {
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

test("多批次预占、到期、失败恢复、重复处理和剩余额度竞争", () => {
  const { ctx, run, state, generate } = setup()
  run(admin, "credits.grant", { userId: a.id, amount: 2, days: 1 })
  run(admin, "credits.grant", { userId: a.id, amount: 6 })
  const first = generate(), second = generate()
  assert.throws(() => generate())
  assert.equal(state().reserved, 8)
  assert.throws(() => run(b, "ai.finish", { ...first, success: false }))
  ctx.now += day
  run(a, "ai.finish", { ...first, success: false })
  assert.equal(state().balance, 2)
  run(a, "ai.finish", { ...second, success: true })
  assert.throws(() => run(a, "ai.finish", { ...second, success: false }))
  assert.equal(state().reserved, 0)
  assert.equal(state().tasks[0].output, `/api/tasks/${second.taskId}/media.svg`)
})

test("已用积分追缴、取消在途预占、后续发放抵扣以及负债归零", () => {
  const { ctx, run, state, order, generate } = setup()
  const first = order()
  run(a, "billing.pay", first)
  run(a, "ai.finish", { ...generate(), success: true })
  const pending = generate()
  run(admin, "billing.refund", first)
  assert.throws(() => run(a, "ai.finish", { ...pending, success: true }))
  assert.equal(state().balance, -4)
  assert.equal(state().reserved, 0)
  run(admin, "credits.grant", { userId: a.id, amount: 10, days: 1 })
  assert.equal(state().balance, 6)
  ctx.now += day
  assert.equal(state().balance, 0)
  run(a, "notification.read")
  assert.equal(state().balance, 0)
})

test("佣金超提、退款撤销未支付申请、已付追缴", () => {
  const { run, state, order } = setup()
  run(b, "system.signup")
  run(a, "system.signup", { ref: state(b).referralCode })
  assert.throws(() => run(a, "system.signup"))
  const withdraw = () => run(b, "affiliate.withdraw", { amount: 180, account: "bank" })
  for (const paid of [false, true]) {
    const ref = order()
    run(a, "billing.pay", ref)
    const id = withdraw()
    assert.throws(withdraw)
    if (paid) run(admin, "affiliate.decide", { ...id, approve: true })
    run(admin, "billing.refund", ref)
    assert.throws(() => run(admin, "affiliate.decide", { ...id, approve: true }))
    assert.equal(state(b).affiliate.available, paid ? -180 : 0)
  }
})

test("兑换、付费审核、工单隔离、公开内容和 Agent 读取范围", () => {
  const { run, state } = setup()
  const code = run(admin, "redeem.create", { amount: 5, days: 2, limit: 1 })
  run(a, "credits.redeem", code)
  assert.throws(() => run(a, "credits.redeem", code))
  assert.throws(() => run(b, "credits.redeem", code))
  const ticket = run(a, "ticket.open", { subject: "提问", body: "信息" })
  assert.throws(() => run(b, "ticket.reply", { ...ticket, body: "回复" }))
  run(admin, "ticket.reply", { ...ticket, body: "回复" })
  run(a, "ticket.close", ticket)
  const { orderId, id } = run(a, "submission.create", { title: "云", url: "https://example.org", body: "简介" })
  assert.throws(() => run(admin, "submission.review", { id, approve: true }))
  run(a, "billing.pay", { orderId })
  run(admin, "submission.review", { id, approve: false })
  assert.equal(state().orders[0].status, "refunded")
  assert.equal(state(null).showcase.length, 0)
  run(admin, "post.publish", { title: "诗", slug: "poem", body: "星空" })
  assert.ok(!("posts" in state(null)))
  assert.equal(run(a, "post.get", { slug: "poem" }).body, "星空")
  assert.equal(state(null).tickets.length, 0)
  assert.equal(state(a).admin, undefined)
  assert.equal(run(admin, "workspace.read").admin, undefined)
  assert.ok(!("tickets" in state(admin).admin!))
  assert.equal(state(a).tickets.length, 1)
})

test("对话上下文按用户隔离，删除后不保留消息，积分账本独立", () => {
  const { run, state } = setup()
  run(a, "system.signup")
  const { id, taskId } = run(a, "ai.chat", { prompt: "我的书店叫海风" })
  assert.throws(() => run(a, "ai.chat", { id, prompt: "并发消息" }))
  assert.throws(() => run(a, "ai.deleteChat", { id }))
  run(a, "ai.finish", { taskId, success: true })
  assert.throws(() => run(b, "ai.chat", { id, prompt: "他人请求" }))
  assert.throws(() => run(admin, "ai.deleteChat", { id }))
  const next = run(a, "ai.chat", { id, prompt: "上一句说了什么" })
  run(a, "ai.finish", { taskId: next.taskId, success: true })
  const chat = state().conversations[0]
  assert(chat.turns)
  assert.equal(chat.turns[1].output, "我的书店叫海风")
  assert.equal(state().tasks.length, 0)
  assert.equal(state(admin).conversations.length, 0)
  assert.equal(state().balance, 28)
  run(a, "ai.deleteChat", { id })
  assert.ok(!JSON.stringify(state()).includes("海风"))
  assert.equal(state().balance, 28)
})

test("文章分类可选、可清空，最长 40 字符", () => {
  const { run } = setup()
  const post = { title: "开篇", body: "正文", slug: "intro" }
  const result = run(admin, "post.publish", { ...post, category: "  更新  " })
  assert.equal(result.category, "更新")
  assert.equal(run(a, "post.get", { slug: post.slug }).category, "更新")
  assert.throws(() => run(admin, "post.publish", { ...post, id: result.id, category: "序".repeat(41) }))
  assert.deepEqual(run(admin, "post.publish", { ...post, id: result.id, category: " " }), { id: result.id })
  assert.equal(run(a, "post.get", { slug: post.slug }).category, undefined)
})

test("商品目录独立报价，服务端防改价、待付款快照、停卖与旧订单兼容", () => {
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
  run(b, "submission.create", { title: "甲", body: "乙", url: "https://example.org" })
  assert.equal(state(b).orders[0].amount, 890)
})

test("会员批次快照、兑换时限、失效边界和不影响付费会员", () => {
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

test("首购、前 N 笔、佣金取整、解冻边界、提现门槛、退款不恢复首购名额", () => {
  const { run, state, order, ctx } = setup()
  run(b, "system.signup")
  run(a, "system.signup", { ref: state(b).referralCode })
  const rules = { basisPoints: 1999, mode: "first", firstN: 2, freezeDays: 2, minimum: 150 }
  assert.throws(() => run(admin, "affiliate.configure", { ...rules, freezeDays: -1 }))
  assert.throws(() => run(a, "affiliate.configure", rules))
  run(admin, "affiliate.configure", rules)
  function buy() {
    const ref = order()
    run(a, "billing.pay", ref)
    return ref
  }
  const first = buy()
  assert.equal(state(b).affiliate.frozen, 179)
  run(admin, "billing.refund", first)
  buy()
  assert.equal(state(b).affiliate.frozen, 0)
  run(admin, "affiliate.configure", { ...rules, firstN: 3, mode: "firstN" })
  buy()
  buy()
  assert.equal(state(b).affiliate.frozen, 179)
  run(admin, "affiliate.configure", { ...rules, mode: "all", freezeDays: 0, basisPoints: 0 })
  buy()
  ctx.now += 2 * day - 1
  const withdraw = (amount: number) => run(b, "affiliate.withdraw", { amount, account: "bank" })
  assert.throws(() => withdraw(179))
  ctx.now++
  assert.equal(state(b).affiliate.available, 179)
  assert.throws(() => withdraw(149))
  withdraw(150)
  assert.equal(state(b).affiliate.available, 29)
})

test("查询元数据、管理员授权和分页参数在领域内校验", () => {
  const { run } = setup()
  for (const { meta } of queries) {
    assert.equal(meta.write, false)
    assert.equal(meta.approval, false)
    assert.throws(() => run(null, meta.name), /请先登录/)
    if (meta.role === "admin") assert.throws(() => run(a, meta.name), /需要管理员权限/)
    const args = meta.name === "my.conversation" ? { id: "x" } : meta.name === "admin.timeline" ? { userId: a.id } : {}
    assert.throws(() => run(admin, meta.name, { ...args, limit: 101 }), /参数 limit/)
    assert.throws(() => run(admin, meta.name, { ...args, offset: -1 }), /参数 offset/)
  }
  const filter = { query: "  alice  ", limit: 100, offset: 0, status: "paid" }
  assert.deepEqual(run(admin, "billing.payments", filter), { ...filter, query: "alice" })
  assert.throws(() => run(admin, "billing.payments", { status: "pending" }))
  assert.throws(() => run(admin, "admin.timeline"))
  assert.throws(() => run(admin, "admin.timeline", { userId: a.id, offset: -1 }))
})

test("按模块装配履约，订阅先于积分，投稿和佣金可各自关闭", () => {
  const ids = (...features: string[]) => builtins(key => features.includes(key)).map(h => h.id)
  assert.deepEqual(ids(), [])
  assert.deepEqual(ids("billing"), ["subscription", "credits"])
  assert.deepEqual(ids("billing", "showcase"), ["subscription", "credits", "submission"])
  assert.deepEqual(ids("billing", "affiliate"), ["subscription", "credits", "commission"])
})
