import { enabled } from "../product.ts"
import assert from "node:assert/strict"
import test from "node:test"
import { a, b, admin, setup } from "./fixtures.ts"

test("工单隔离与管理员回复", { skip: !enabled("support") }, () => {
  const { run, state } = setup()
  const ticket = run(a, "ticket.open", { subject: "提问", body: "信息" })
  assert.throws(() => run(b, "ticket.reply", { ...ticket, body: "回复" }))
  run(admin, "ticket.reply", { ...ticket, body: "回复" })
  run(a, "ticket.close", ticket)
  assert.equal(state(null).tickets.length, 0)
  assert.ok(!("tickets" in state(admin).admin!))
  assert.equal(state(a).tickets.length, 1)
})
