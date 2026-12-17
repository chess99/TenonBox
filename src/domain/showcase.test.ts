import { enabled } from "../product.ts"
import assert from "node:assert/strict"
import test from "node:test"
import { a, admin, setup } from "./fixtures.ts"

test("投稿付费后才能审核，拒绝后退款且不公开", { skip: !enabled("showcase") || !enabled("billing") }, () => {
  const { run, state } = setup()
  const { orderId, id } = run(a, "submission.create", { title: "云", url: "https://example.org", body: "简介" })
  assert.throws(() => run(admin, "submission.review", { id, approve: true }))
  run(a, "billing.pay", { orderId })
  run(admin, "submission.review", { id, approve: false })
  assert.equal(state().orders[0].status, "refunded")
  assert.equal(state(null).showcase.length, 0)
})
