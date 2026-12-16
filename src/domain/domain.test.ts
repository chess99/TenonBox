import assert from "node:assert/strict"
import test from "node:test"
import { execute, initial, view, type Context, type User } from "./index.ts"
import { day } from "./model.ts"

const start = Date.UTC(2028, 0, 31)
function user(id: string): User {
  return { id, role: id === "admin" ? "admin" : "user", email: id + "@example.org", verified: true, name: id, createdAt: start }
}
const [a, b, admin] = ["alice", "bob", "admin"].map(user)
function setup() {
  let s = initial()
  const ctx: Context = { user: null, now: start, sandbox: true, users: [a, b, admin] }
  function run(actor: User | null, name: string, args = {}) {
    const draft = structuredClone(s)
    const result = execute(draft, { ...ctx, user: actor }, name, args)
    s = JSON.parse(JSON.stringify(draft))
    return result as Record<string, string>
  }
  function state(actor: User | null = a) { return view(s, { ...ctx, user: actor }) }
  function order(planId = "spark") { return run(a, "billing.checkout", { planId }) }
  function generate(kind = "image") { return run(a, "ai.create", { kind, prompt: "石榴与山" }) }
  return { ctx, run, state, order, generate }
}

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

test("闰年自然月、提前续费去重、取消和续费退款", () => {
  const { ctx, run, state, order } = setup()
  run(a, "billing.pay", order("studio-month"))
  assert.equal(state().subscription?.expiresAt, Date.UTC(2028, 1, 29))
  run(a, "billing.cancel")
  assert.equal(state().subscription?.status, "canceled")
  const renewal = run(a, "billing.renew")
  assert.deepEqual(run(a, "billing.renew"), renewal)
  run(a, "billing.pay", renewal)
  assert.throws(() => run(a, "billing.renew"))
  assert.equal(state().subscription?.expiresAt, Date.UTC(2028, 2, 31))
  run(admin, "billing.refund", renewal)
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
  assert.match(state().tasks[0].output!, /^data:image\/svg/)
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
  assert.equal(state(null).posts.length, 1)
  assert.equal(state(null).tickets.length, 0)
  assert.equal(state(a).admin, undefined)
  assert.equal(run(admin, "workspace.read").admin, undefined)
  assert.equal(state(admin).admin?.tickets.length, 1)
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
  assert.equal(state().conversations[0].turns[1].output, "我的书店叫海风")
  assert.equal(state().tasks.length, 0)
  assert.equal(state(admin).conversations.length, 0)
  assert.equal(state().balance, 28)
  run(a, "ai.deleteChat", { id })
  assert.ok(!JSON.stringify(state()).includes("海风"))
  assert.equal(state().balance, 28)
})

test("文章分类可选、可清空，最长 40 字符", () => {
  const { run, state } = setup()
  const post = { title: "开篇", body: "正文", slug: "intro" }
  const result = run(admin, "post.publish", { ...post, category: "  更新  " })
  assert.equal(result.category, "更新")
  assert.equal(state(null).posts[0].category, "更新")
  assert.throws(() => run(admin, "post.publish", { ...post, id: result.id, category: "序".repeat(41) }))
  assert.deepEqual(run(admin, "post.publish", { ...post, id: result.id, category: " " }), { id: result.id })
  assert.equal(state(null).posts[0].category, undefined)
})
