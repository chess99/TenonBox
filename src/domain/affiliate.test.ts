import { enabled } from "../product.ts"
import assert from "node:assert/strict"
import test from "node:test"
import { a, b, admin, setup } from "./fixtures.ts"
import { day } from "./model.ts"

test("佣金超提、退款撤销未支付申请、已付追缴", { skip: !enabled("affiliate") || !enabled("billing") }, () => {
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

test("首购、前 N 笔、佣金取整、解冻边界、提现门槛、退款不恢复首购名额", { skip: !enabled("affiliate") || !enabled("billing") }, () => {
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
