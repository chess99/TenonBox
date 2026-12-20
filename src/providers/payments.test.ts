import { enabled } from "../product.ts"
import test from "node:test"
import assert from "node:assert/strict"
import { createHmac } from "node:crypto"
import { setup, refundReads } from "./fixtures.ts"

const hmac = (key: string, raw: string) => createHmac("sha256", key).update(raw).digest("hex")

test("Stripe 服务端定价、会话去重、签名时效、金额匹配、退款乱序和重放", { skip: !enabled("billing") }, async t => {
  const { state, mock, orderId, send, open } = setup(t, (url, opts) => {
    if (opts.method === "GET") return refundReads(url, orderId, 900) ?? assert.fail(url)
    assert.equal(url, "https://api.stripe.com/v1/checkout/sessions")
    assert.equal((opts.body as URLSearchParams).get("line_items[0][price_data][unit_amount]"), "900")
    return { id: "cs_1", url: "https://checkout.stripe.com/session" }
  })
  await open("stripe")
  await open("stripe")
  assert.equal(mock.mock.callCount(), 1)
  await assert.rejects(open("creem"))
  const event = (type: string, data: object, key = "stripe-hook", age = 0) => {
    const raw = { type, livemode: false, data: { object: { currency: "usd", payment_intent: "pi_1", ...data } } }
    const time = Math.floor(Date.now() / 1000) - age
    const sign = hmac(key, time + "." + JSON.stringify(raw))
    return send("payments/stripe/webhook", raw, { "stripe-signature": "t=" + time + ",v1=" + sign })
  }
  const paid = { id: "cs_1", mode: "payment", payment_status: "paid", client_reference_id: orderId, amount_total: 900 }
  const name = "checkout.session.completed"
  const undo = () => event("charge.refunded", { refunded: true, amount_refunded: 900, amount: 900 })
  await assert.rejects(event(name, paid, "forged"))
  await assert.rejects(event(name, paid, undefined, 1000))
  await assert.rejects(event(name, { ...paid, amount_total: 1 }))
  await assert.rejects(event(name, { ...paid, id: "other" }))
  await assert.rejects(undo())
  assert.equal(state().balance, 30)
  await event(name, paid)
  await event(name, paid)
  assert.equal(state().balance, 130)
  await undo()
  await undo()
  await event(name, paid)
  assert.equal(state().balance, 30)
})

test("Creem 使用商户产品、含税支付回调及全额退款", { skip: !enabled("billing") }, async t => {
  const { open, send, orderId, state } = setup(t, (url, opts) => {
    assert.equal(url, "https://test-api.creem.io/v1/checkouts")
    assert.equal(JSON.parse(String(opts.body)).product_id, "prod_1")
    return { id: "ch", checkout_url: "https://test.creem.io/pay" }
  })
  await open("creem")
  const notice = (body: object) => send("payments/creem/webhook", body, { "creem-signature": hmac("creem-hook", JSON.stringify(body)) })
  await notice({ eventType: "checkout.completed", object: { id: "ch", request_id: orderId, order: {
    amount: 900, amount_paid: 990, amount_due: 990, currency: "USD", status: "paid", transaction: "tx",
  } } })
  assert.equal(state().balance, 130)
  await notice({ eventType: "refund.created", object: { status: "succeeded", transaction: {
    id: "tx", currency: "USD", amount: 900, amount_paid: 990, refunded_amount: 990, status: "refunded",
  } } })
  assert.equal(state().balance, 30)
})

test("PayPal 先验证通知再捕获，重试不重复扣款", { skip: !enabled("billing") }, async t => {
  let verified = false, count = 0
  const unit = { amount: { value: "9.00", currency_code: "USD" } }
  const { open, send, orderId, state } = setup(t, (url, opts) => {
    if (url.endsWith("oauth2/token")) return { access_token: "token" }
    if (url.endsWith("/verify-webhook-signature")) return { verification_status: verified ? "SUCCESS" : "FAILURE" }
    if (url.endsWith("/orders")) return { id: "pp", links: [{ rel: "payer-action", href: "https://paypal.com/checkout" }] }
    assert.equal(url, "https://api-m.sandbox.paypal.com/v2/checkout/orders/pp/capture")
    assert.equal(new Headers(opts.headers).get("PayPal-Request-Id"), "capture-pp")
    count++
    return { id: "pp", purchase_units: [{ payments: { captures: [{ ...unit, status: "COMPLETED", id: "cap" }] } }] }
  })
  await open("paypal")
  const hook = () => send("payments/paypal/webhook", { event_type: "CHECKOUT.ORDER.APPROVED", resource: {
    id: "pp", status: "APPROVED", purchase_units: [{ ...unit, custom_id: orderId }],
  } }, Object.fromEntries(["auth-algo", "cert-url", "transmission-id", "transmission-sig", "transmission-time"].map(h => ["paypal-" + h, "x"])))
  await assert.rejects(hook())
  assert.equal(count, 0)
  verified = true
  await hook()
  await hook()
  assert.equal(count, 1)
  assert.equal(state().balance, 130)
})

test("Stripe 订阅首付与续费乱序、同一周期重复发票、取消和退款", { skip: !enabled("billing") }, async t => {
  let binding = "", cancellations = 0
  const { ctx, open, send, orderId, run, state } = setup(t, (url, opts) => {
    if (opts.method === "GET") return refundReads(url, orderId, 1900, binding) ?? assert.fail(url)
    const body = opts.body as URLSearchParams
    if (url.endsWith("/sessions")) {
      assert.equal(body.get("mode"), "subscription")
      assert.equal(body.get("line_items[0][price_data][recurring][interval]"), "month")
      binding = body.get("subscription_data[metadata][tenonBinding]")!
      return { id: "cs", url: "https://checkout.stripe.com/start" }
    }
    assert.ok(url.endsWith("/subscriptions/sub_x"))
    assert.equal(body.get("cancel_at_period_end"), "true")
    cancellations++
    return { id: "sub_x", cancel_at_period_end: true }
  }, true)
  await open("stripe")
  const event = (type: string, data: object) => {
    const raw = { type, livemode: false, data: { object: data } }
    const time = Math.floor(Date.now() / 1000)
    const sign = hmac("stripe-hook", time + "." + JSON.stringify(raw))
    return send("payments/stripe/webhook", raw, { "stripe-signature": "t=" + time + ",v1=" + sign })
  }
  const now = Math.floor(ctx.now / 1000)
  const span = 31 * 86400
  const invoice = (i: number, id = String(i)) => event("invoice.paid", {
    id: "in_" + id, payment_intent: "pi_" + id, subscription: "sub_x", status: "paid",
    billing_reason: i === 0 ? "subscription_create" : "subscription_cycle",
    currency: "usd", amount_paid: 1900, amount_due: 1900,
    subscription_details: { metadata: { orderId, tenonBinding: binding } },
    lines: { data: [{ quantity: 1, period: { start: now + i * span, end: now + (i + 1) * span },
      price: { unit_amount: 1900, recurring: { interval_count: 1, interval: "month" } } }] },
  })
  ctx.now += span * 1000
  await assert.rejects(invoice(1))
  await invoice(0)
  await invoice(1)
  await invoice(0)
  await invoice(1)
  await assert.rejects(invoice(1, "other"))
  assert.equal(state().balance, 300)
  assert.equal(state().orders.length, 2)
  assert.equal(state().subscription?.expiresAt, (now + 2 * span) * 1000)
  assert.throws(() => run("billing.cancel", {}))
  assert.throws(() => run("billing.renew", {}))
  await send("payments/stripe/cancel", {})
  await send("payments/stripe/cancel", {})
  assert.equal(cancellations, 1)
  await event("customer.subscription.updated", { id: "sub_x", cancel_at_period_end: false })
  assert.equal(state().subscription?.status, "canceled")
  assert.ok(!JSON.stringify(state()).includes(binding))
  assert.ok(!JSON.stringify(state()).includes("checkout.stripe.com"))
  await event("charge.refunded", { refunded: true, amount_refunded: 1900, amount: 1900, currency: "usd", payment_intent: "pi_1" })
  await invoice(1)
  assert.equal(state().balance, 0)
})
