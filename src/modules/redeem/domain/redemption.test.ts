import assert from 'node:assert/strict'
import test from 'node:test'
import { a, b, admin, start, setup } from '../../../domain/fixtures.ts'
import { day, type User } from '../../../domain/model.ts'
import { registerFulfillment } from '../../billing/domain/fulfillment.ts'
import { enabled } from '../../../product.ts'

test("新增付费兑换码与默认履约一起提交、回滚，重放不重复执行", { skip: !enabled("redeem") }, t => {
  const { run, order, state, records } = setup()
  const item = order("studio-month")
  const payment = { ...item, reference: "receipt", currency: "USD", amount: 1900 }
  let fail = true
  const remove = registerFulfillment({
    id: "bonus-code",
    paid(s, order) {
      assert.equal(s.batches[0].expiresAt, order.periodEnd)
      s.codes.push({ code: order.id, amount: 10, limit: 1, expiresAt: order.periodEnd!, usedCount: 0 })
      if (fail) throw Error("发码失败")
    },
    refunded(s, order) {
      assert.equal(s.codes.pop()?.code, order.id)
      if (fail) throw Error("撤码失败")
    },
  })
  t.after(remove)
  assert.throws(() => run(null, "system.pay", payment), /发码失败/)
  assert.equal(state().orders![0].status, "pending")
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
  assert.equal(state().orders![0].status, "paid")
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

test("兑换码不可重复领取或超额使用", { skip: !enabled("redeem") }, () => {
  const { run } = setup()
  const code = run(admin, "redeem.create", { amount: 5, days: 2, limit: 1 })
  run(a, "credits.redeem", code)
  assert.throws(() => run(a, "credits.redeem", code))
  assert.throws(() => run(b, "credits.redeem", code))
})

test("会员批次快照、兑换时限、失效边界和不影响付费会员", { skip: !enabled("redeem") }, () => {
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
  assert.equal(state().orders!.length, 1)
  ctx.now += day
  assert.throws(() => redeem(b, codes[1]))
  assert.equal(state().balance, 3900)
  ctx.now += day
  assert.equal(state(b).balance, 0)
  assert.equal(state(b).membership?.status, "expired")
  ctx.now += day
  assert.equal(state().balance, 3600)
})

test("单笔兑换撤销保留其他会员时长与已使用积分", { skip: !enabled("redeem") }, () => {
  const { ctx, run, state, records } = setup()
  const { code } = run(admin, "redeem.create", {
    limit: 2, days: 20, planId: "studio-month", memberDays: 10, creditDays: 4,
  })
  run(a, "credits.redeem", { code })
  const claim = records().redeemClaims![0]
  assert.equal(records().batches.find(b => b.id === claim.rights.grantId)?.expiresAt, start + 4 * day)
  ctx.now += 2 * day
  run(admin, "billing.gift", { userId: a.id, planId: "studio-month", memberDays: 7 })
  assert.equal(state().membership?.expiresAt, start + 17 * day)
  if (enabled("ai")) {
    const completed = run(a, "ai.create", { kind: "image", prompt: "当地演示" })
    run(a, "ai.finish", { taskId: completed.taskId, success: true })
  }
  assert.throws(() => run(b, "redeem.revoke", { code, userId: a.id }), /管理员/)
  const outcome = run(admin, "redeem.revoke", { code, userId: a.id })
  assert.equal(outcome.recovered, enabled("ai") ? 296 : 300)
  assert.equal(outcome.removedMs, 8 * day)
  assert.equal(state().membership?.expiresAt, start + 9 * day)
  assert.equal(state().balance, 300)
  assert.equal(run(admin, "redeem.revoke", { code, userId: a.id }).alreadyRevoked, true)
  assert.throws(() => run(a, "credits.redeem", { code }), /已使用/)
  assert.equal(records().ledger.filter(x => x.type === "revoke").length, 1)
  run(b, "credits.redeem", { code })
  assert.equal(state(b).balance, 300)
})

test("已撤销的将来会员段不会使权益重新生效；兑换积分到期独立", { skip: !enabled("redeem") }, () => {
  const { ctx, run, state } = setup()
  run(admin, "billing.gift", { userId: a.id, planId: "studio-month", memberDays: 4 })
  const { code } = run(admin, "redeem.create", { limit: 1, days: 10, planId: "studio-month", memberDays: 4 })
  run(a, "credits.redeem", { code })
  run(admin, "redeem.revoke", { code, userId: a.id })
  assert.equal(state().membership?.expiresAt, start + 4 * day)
  const small = run(admin, "redeem.create", { limit: 1, days: 10, amount: 25, creditDays: 1 })
  run(admin, "redeem.codeState", { code: small.code, active: false })
  assert.throws(() => run(a, "credits.redeem", { code: small.code }), /失效/)
  run(admin, "redeem.codeState", { code: small.code, active: true })
  run(a, "credits.redeem", { code: small.code })
  assert.equal(state().balance, 325)
  ctx.now += day
  assert.equal(state().balance, 300)
  assert.equal(run(admin, "redeem.revoke", { code: small.code, userId: a.id }).recovered, 0)
})
