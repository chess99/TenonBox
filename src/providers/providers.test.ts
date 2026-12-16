import test, { type TestContext } from "node:test"
import assert from "node:assert/strict"
import { createHmac } from "node:crypto"
import { execute, initial, view, type Context, type User } from "../domain/index.ts"
import { sqliteStore } from "../platform/local.ts"
import { signup } from "../platform/auth.ts"
import { maintain, write } from "../platform/db/select.ts"
import { snapshot } from "../platform/backup.ts"
import { runModel } from "./models.ts"
import type { Mutate } from "./types.ts"
import { signedPut } from "./storage.ts"
import { provider, providers, type ProviderEnv } from "./index.ts"

const env: ProviderEnv = {
  APP_URL: "https://app.invalid", PAYMENT_TEST_MODE: "true",
  STRIPE_SECRET_KEY: "stripe", STRIPE_WEBHOOK_SECRET: "stripe-hook",
  CREEM_API_KEY: "creem", CREEM_WEBHOOK_SECRET: "creem-hook", CREEM_PRODUCTS: '{"spark":"prod_1"}',
  PAYPAL_CLIENT_ID: "merchant", PAYPAL_CLIENT_SECRET: "secret", PAYPAL_WEBHOOK_ID: "hook",
  OPENAI_API_KEY: "my-secret", GEMINI_API_KEY: "my-gemini",
  IMAGE_PUT_URL: "https://store.invalid/write", IMAGE_WRITE_TOKEN: "write", IMAGE_PUBLIC_URL: "https://cdn.invalid/",
}
const user: User = { id: "a", role: "user", verified: true, createdAt: 0, name: "test", email: "a@example.org" }
const hmac = (key: string, raw: string) => createHmac("sha256", key).update(raw).digest("hex")
type Reply = (url: string, options: RequestInit) => unknown
function setup(t: TestContext, reply: Reply, recurring = false, extra: ProviderEnv = {}) {
  const settings = { ...env, STRIPE_AUTO_RENEW: String(recurring), ...extra }
  let state = initial()
  const ctx: Context = { now: Date.now(), sandbox: false, user, users: [user], providers: providers(settings) }
  const run = (name: string, args: object) =>
    execute(state, ctx, name, { ...args }) as Record<string, string>
  run("system.signup", {})
  const { orderId } = run("billing.checkout", { planId: recurring ? "studio-month" : "spark" })
  const mock = t.mock.method(globalThis, "fetch", async (url: string, opts: RequestInit) => {
    const result = await reply(String(url), opts)
    return result instanceof Response ? result : Response.json(result)
  })
  t.after(() => mock.mock.restore())
  const send = (path: string, body: unknown, headers = {}) => {
    const req = new Request("https://app.invalid/api/" + path, { method: "POST", headers, body: JSON.stringify(body) })
    return provider(req, settings, async fn => {
      const draft = structuredClone(state)
      const result = fn(draft, { ...ctx, user: path.endsWith("/webhook") ? null : user })
      state = draft
      return result
    })
  }
  const open = (p: string) => send("payments/" + p + "/session", { orderId })
  return { ctx, mock, orderId, send, open, run, state: () => view(state, ctx) }
}

test("Stripe 服务端定价、会话去重、签名时效、金额匹配、退款乱序和重放", async t => {
  const { state, mock, orderId, send, open } = setup(t, (url, opts) => {
    assert.equal(url, "https://api.stripe.com/v1/checkout/sessions")
    assert.equal((opts.body as URLSearchParams).get("line_items[0][price_data][unit_amount]"), "900")
    return { id: "cs1", url: "https://checkout.stripe.com/session" }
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
  const paid = { id: "cs1", mode: "payment", payment_status: "paid", client_reference_id: orderId, amount_total: 900 }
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

test("Creem 使用商户产品、含税支付回调及全额退款", async t => {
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

test("PayPal 先验证通知再捕获，重试不重复扣款", async t => {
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

test("派发后回写中断不重复计费，维护按首次派发时间释放两类预占", async t => {
  const db = await sqliteStore(":memory:", "production")
  t.after(() => db.close())
  const settings = { ...env, FAL_KEY: "test", KIE_API_KEY: "test", REPLICATE_API_TOKEN: "test", REPLICATE_IMAGE_VERSION: "v" }
  const start = Date.now()
  let now = start
  t.mock.method(Date, "now", () => now)
  const owner = await write(db, q => q.account(user.email, true), s => signup(s, settings, user.email, user.name, true))
  const context = () => ({ user: owner, users: [owner], sandbox: false, now, providers: providers(settings) })
  const mutate: Mutate = (fn, target) => write(db, q => q.provider(owner.id, target), s => fn(s.domain, context()))
  const create = async (provider: string) => {
    const kind = provider === "openai" ? "text" : "image"
    const { taskId } = await write(db, q => q.wallet(owner.id), s =>
      execute(s.domain, context(), "ai.create", { kind, prompt: "山" }) as { taskId: string })
    return { taskId, provider }
  }
  const fetch = t.mock.method(globalThis, "fetch", async (_url: string, options: RequestInit) =>
    Response.json(options.method === "POST" ? {
      id: "job", request_id: "job", code: 200, data: { taskId: "job" }, choices: [{ message: { content: "结果" } }],
    } : { request_id: "job", status: "IN_PROGRESS" }))
  const interrupted = []
  for (const provider of ["fal", "kie", "replicate", "openai"]) {
    const task = await create(provider)
    interrupted.push(task)
    let writes = 0
    const crash: Mutate = async (fn, target) => {
      if (++writes === 2) throw Error("模拟回写中断")
      return mutate(fn, target)
    }
    await assert.rejects(runModel(settings, crash, task), /模拟回写中断/)
  }
  const queued = await create("fal")
  await runModel(settings, mutate, queued)
  const rows = (await snapshot(db)).tasks
  for (const task of interrupted) {
    const saved = rows.find(r => r.id === task.taskId)!
    assert.equal(saved.dispatched_at, start)
    assert.equal(saved.provider, task.provider)
    assert.equal(saved.prediction_id, null)
  }
  assert.equal(rows.find(r => r.id === queued.taskId)?.prediction_id, "job")
  now += 300_000 // 轮询租约已过，派发锁仍然有效。
  await maintain(db)
  for (const task of interrupted) {
    const retry = runModel(settings, mutate, task)
    if (task.provider === "openai") await assert.rejects(retry, /正在生成/)
    else assert.deepEqual(await retry, { taskId: task.taskId, status: "pending", pending: true })
  }
  assert.equal(fetch.mock.callCount(), 5)
  now++
  await Promise.all([maintain(db), maintain(db)])
  const after = await snapshot(db)
  assert.equal(after.tasks.filter(r => r.status === "failed").length, 4)
  assert.equal(after.credit_ledger.filter(r => r.type === "release").length, 4)
  assert.equal(after.credit_batches[0].remaining, 26)
  for (const task of interrupted) assert.deepEqual(await runModel(settings, mutate, task),
    { taskId: task.taskId, status: "failed", pending: false, error: "等待生成超时" })
  now = start + 3_600_000
  await maintain(db)
  assert.deepEqual(await runModel(settings, mutate, queued), { taskId: queued.taskId, status: "pending", pending: true })
  assert.equal(fetch.mock.callCount(), 6)
  assert.equal(fetch.mock.calls[5].arguments[1]?.method ?? "GET", "GET")
  now++
  await maintain(db)
  await maintain(db)
  const final = await snapshot(db)
  assert.equal(final.tasks.filter(r => r.status === "failed").length, 5)
  assert.equal(final.credit_ledger.filter(r => r.type === "release").length, 5)
  assert.equal(final.credit_batches[0].remaining, 30)
})

test("超时的首次领取和迟到的预测编号都不能延长预占", async t => {
  const { run, send, ctx, mock, state } = setup(t, () => {
    ctx.now += 300_001
    return { request_id: "late" }
  }, false, { FAL_KEY: "test" })
  const task = () => ({ taskId: run("ai.create", { kind: "image", prompt: "山" }).taskId, provider: "fal" })
  const old = task()
  ctx.now += 3_600_001
  const timeout = async (input: typeof old) => assert.deepEqual(await (await send("ai/run", input)).json(),
    { taskId: input.taskId, status: "failed", pending: false, error: "等待生成超时" })
  await timeout(old)
  assert.equal(mock.mock.callCount(), 0)
  await timeout(task())
  assert.equal(mock.mock.callCount(), 1)
  assert.equal(state().balance, 30)
  assert.equal(state().reserved, 0)
  assert.ok(state().tasks.every(task => task.status === "failed"))
})

test("同步生成领取前和结果回写时超时均返回失败，只释放一次预占", async t => {
  const { run, send, ctx, state, mock } = setup(t, () => {
    ctx.now += 300_001
    return { choices: [{ message: { content: "迟到的结果" } }] }
  })
  for (const expired of [true, false]) {
    const { taskId } = run("ai.create", { kind: "text", prompt: "标题" })
    if (expired) ctx.now += 3_600_001
    for (let i = 0; i < 2; i++) {
      const result = await (await send("ai/run", { taskId, provider: "openai" })).json()
      assert.deepEqual(result, { taskId, status: "failed", pending: false, error: "等待生成超时" })
    }
    assert.equal(state().balance, 30)
    assert.equal(state().reserved, 0)
    assert.equal(state().tasks[0].output, undefined)
    assert.equal(state().ledger.filter(v => v.sourceId === taskId && v.type === "release").length, 1)
  }
  assert.equal(mock.mock.callCount(), 1)
})

test("模型领取并发、密钥脱敏、失败恢复和图像持久化", async t => {
  const { send, run, state, mock } = setup(t, (url, opts) => {
    if (url.includes("googleapis.com")) throw new Error("my-gemini")
    if (url.includes("images/generations")) return { data: [{ b64_json: "iVBORw0KGgo=" }] }
    if (url.startsWith("https://store.invalid/write/")) {
      assert.equal(opts.method, "PUT")
      return {}
    }
    assert.equal(url, "https://api.openai.com/v1/chat/completions")
    return { choices: [{ message: { content: "早上好" } }] }
  })
  const create = (kind = "text") => run("ai.create", { kind, prompt: "早" })
  const ask = (task: object, provider = "openai") => send("ai/run", { ...task, provider })
  const task = create()
  const answers = await Promise.allSettled([ask(task), ask(task)])
  assert.equal(answers.filter(a => a.status === "fulfilled").length, 1)
  assert.deepEqual(await (await ask(task)).json(), { taskId: task.taskId, status: "succeeded", pending: false })
  assert.equal(mock.mock.callCount(), 1)
  assert.equal(state().tasks[0].output, "早上好")
  const bad = create()
  assert.deepEqual(await (await ask(bad, "gemini")).json(),
    { taskId: bad.taskId, status: "failed", pending: false, error: "生成服务暂时不可用" })
  assert.equal(state().balance, 29)
  assert.ok(!JSON.stringify(state()).includes("my-gemini"))
  assert.equal(state().reserved, 0)
  await ask(create("image"))
  assert.match(state().tasks[0].output!, /^https:\/\/cdn\.invalid\/.+\.png$/)
  assert.equal(state().balance, 25)
})

test("Stripe 订阅首付与续费乱序、同一周期重复发票、取消和退款", async t => {
  let binding = "", cancellations = 0
  const { ctx, open, send, orderId, run, state } = setup(t, (url, opts) => {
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

test("R2 路径式 SigV4 签名和临时凭据", async () => {
  const env = {
    S3_ENDPOINT: "https://example.r2.cloudflarestorage.com", S3_BUCKET: "tenon",
    S3_ACCESS_KEY_ID: "id", S3_SECRET_ACCESS_KEY: "secret", S3_REGION: "auto", S3_PUBLIC_URL: "https://public.invalid",
  }
  const date = new Date("2026-09-01T01:02:03.000Z")
  const bytes = new TextEncoder().encode("hello")
  const signed = await signedPut(env, "test.png", "image/png", bytes, date)
  assert.equal(signed.target.href, env.S3_ENDPOINT + "/tenon/test.png")
  assert.match(signed.headers.authorization, /Signature=b79045ae6f6bfd8b57805c125789c6f133b7605b32fbba9b1c94137cd51cdf5f$/)
  const temp = await signedPut({ ...env, S3_SESSION_TOKEN: "token" }, "test.png", "image/png", bytes, date)
  assert.match(temp.headers.authorization, /x-amz-security-token/)
  assert.ok(!JSON.stringify(temp.headers).includes("secret"))
})

test("多轮对话仅传递该会话已完成消息，支持切换至 Gemini", async t => {
  const captured: Record<string, unknown>[] = []
  const { run, send, state } = setup(t, (url, opts) => {
    captured.push(JSON.parse(String(opts.body)))
    if (url.includes("googleapis")) return { candidates: [{ content: { parts: [{ text: "收到" }] } }] }
    return { choices: [{ message: { content: "第一轮回复" } }] }
  })
  const { taskId, id } = run("ai.chat", { prompt: "标题" })
  await send("ai/run", { taskId, provider: "openai" })
  run("ai.chat", { prompt: "私人信息" })
  const next = run("ai.chat", { id, prompt: "继续" })
  await send("ai/run", { taskId: next.taskId, provider: "gemini" })
  assert.deepEqual(captured[1].contents, [
    { role: "user", parts: [{ text: "标题" }] },
    { role: "model", parts: [{ text: "第一轮回复" }] },
    { role: "user", parts: [{ text: "继续" }] },
  ])
  const chat = state().conversations[0]
  assert(chat.turns)
  assert.equal(chat.turns.at(-1)!.output, "收到")
})

test("异步生成轮询可恢复、上传仅一次、持久地址、拒绝外域下载和超时回退", async t => {
  let launches = 0, checks = 0, writes = 0, invalid = false
  const { run, send, ctx, state } = setup(t, (url, opts) => {
    if (url.endsWith("/predictions")) {
      launches++
      return { id: "prediction1", status: "starting" }
    }
    if (url.endsWith("/predictions/prediction1")) {
      if (++checks === 1) throw new Error("临时断网")
      return { id: "prediction1", status: "succeeded", output: invalid ?
        "https://example.invalid/x" : "https://media.replicate.delivery/output" }
    }
    if (url === "https://media.replicate.delivery/output") return new Response("....ftypisom")
    if (url.startsWith("https://s3.invalid/tenon/")) {
      assert.equal(opts.method, "PUT")
      assert.match(new Headers(opts.headers).get("authorization")!, /AWS4-HMAC-SHA256/)
      writes++
      return {}
    }
    throw Error("拒绝")
  }, false, {
    S3_ENDPOINT: "https://s3.invalid", S3_BUCKET: "tenon", S3_ACCESS_KEY_ID: "id", S3_SECRET_ACCESS_KEY: "secret",
    S3_REGION: "us-east-1", S3_PUBLIC_URL: "https://media.invalid", REPLICATE_API_TOKEN: "key", REPLICATE_VIDEO_VERSION: "v",
  })
  const create = () => run("ai.create", { kind: "video", prompt: "星河" })
  const poll = async (task: object) => (await send("ai/run", { ...task, provider: "replicate" })).json()
  const task = create()
  await Promise.all([poll(task), poll(task)])
  assert.equal(launches, 1)
  assert.equal((await poll(task)).pending, true)
  await Promise.all([poll(task), poll(task)])
  await poll(task)
  assert.equal(writes, 1)
  assert.equal(state().balance, 20)
  assert.match(state().tasks[0].output!, /^https:\/\/media\.invalid\/.+\.mp4$/)
  invalid = true
  const bad = create()
  await poll(bad)
  assert.deepEqual(await poll(bad), { taskId: bad.taskId, status: "failed", pending: false, error: "媒体生成未完成" })
  assert.equal(state().balance, 20)
  const late = create()
  await poll(late)
  ctx.now += 3_600_100
  assert.deepEqual(await poll(late), { taskId: late.taskId, status: "failed", pending: false, error: "等待生成超时" })
  assert.equal(state().reserved, 0)
  assert.equal(state().balance, 20)
})

test("OpenRouter 使用 OpenAI 兼容聊天接口并禁用不兼容的图片端点", async t => {
  const extra = { OPENAI_BASE_URL: "https://openrouter.ai/api/v1", OPENAI_MODEL: "openai/gpt-4o-mini" }
  const { run, send, state } = setup(t, (url, opts) => {
    assert.equal(url, "https://openrouter.ai/api/v1/chat/completions")
    const body = JSON.parse(String(opts.body))
    assert.equal(body.model, extra.OPENAI_MODEL)
    assert.equal(body.max_tokens, 4096)
    assert.equal(opts.redirect, "error")
    return { choices: [{ message: { content: "已生成" } }] }
  }, false, extra)
  const { taskId } = run("ai.chat", { prompt: "你好" })
  await send("ai/run", { taskId, provider: "openai" })
  const chat = state().conversations[0]
  assert(chat.turns)
  assert.equal(chat.turns[0].output, "已生成")
  assert.throws(() => run("ai.create", { kind: "image", prompt: "图像" }))
})

for (const provider of ["fal", "kie"]) {
  test(provider + " 异步图片提交、轮询、重试与文件持久化", async t => {
    const fal = provider === "fal"
    const endpoint = fal ? "https://queue.fal.run/fal-ai/flux" : "https://api.kie.ai/api/v1/jobs"
    const statusURL = endpoint + (fal ? "/requests/job123/status" : "/recordInfo?taskId=job123")
    const cdn = fal ? "https://v3b.fal.media/files/b/fixture.png" : "https://tempfile.aiquickdraw.com/as/fixture.png"
    const calls: string[] = []
    let polls = 0
    const { run, send, state } = setup(t, (url, opts) => {
      calls.push(url)
      assert.equal(opts.redirect, "error")
      const auth = new Headers(opts.headers).get("authorization")
      if (url === cdn) {
        assert.equal(auth, null)
        return new Response(Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]))
      }
      if (url.startsWith("https://store.invalid/write/")) {
        assert.equal(auth, "Bearer write")
        assert.equal(opts.method, "PUT")
        return {}
      }
      assert.equal(auth, fal ? "Key fal-key" : "Bearer kie-key")
      if (url === endpoint + (fal ? "/schnell" : "/createTask")) {
        const body = JSON.parse(String(opts.body))
        if (fal) {
          assert.equal(body.image_size, "portrait_4_3")
          assert.equal(body.enable_safety_checker, true)
          return { request_id: "job123", response_url: "https://ignore.invalid/secret" }
        }
        assert.equal(body.model, "google/nano-banana")
        assert.equal(body.input.aspect_ratio, "3:4")
        return { code: 200, data: { taskId: "job123" } }
      }
      if (fal && url === endpoint + "/requests/job123") return { images: [{ url: cdn }] }
      assert.equal(url, statusURL)
      if (++polls === 1) return new Response(null, { status: 503 })
      if (fal) return { request_id: "job123", status: polls === 2 ? "IN_PROGRESS" : "COMPLETED" }
      return { code: 200, data: { taskId: "job123", state: polls === 2 ? "generating" : "success",
        resultJson: JSON.stringify({ resultUrls: [cdn] }) } }
    }, false, { FAL_KEY: "fal-key", KIE_API_KEY: "kie-key", OPENAI_API_KEY: undefined })
    const { taskId } = run("ai.create", { prompt: "森林", kind: "image", style: "alpine:3:4" })
    const ask = async () => (await send("ai/run", { taskId, provider })).json()
    await Promise.all([ask(), ask()])
    assert.equal(calls.length, 1)
    assert.equal(state().reserved, 4)
    await assert.rejects(send("ai/run", { taskId, provider: fal ? "kie" : "fal" }), /绑定/)
    assert.equal((await ask()).pending, true)
    assert.equal((await ask()).pending, true)
    await Promise.all([ask(), ask()])
    await ask()
    assert.equal(polls, 3)
    assert.equal(calls.filter(u => u === cdn).length, 1)
    assert.equal(calls.filter(u => u.startsWith("https://store.invalid/")).length, 1)
    assert.match(state().tasks[0].output!, /^https:\/\/cdn\.invalid\/.+\.png$/)
    assert.equal(state().reserved, 0)
    assert.equal(state().balance, 26)
    assert.ok(!JSON.stringify(state()).includes("job123"))
  })

  test(provider + " 上游拒绝、错误任务与不可信结果地址均释放预占", async t => {
    const fal = provider === "fal"
    let scenario = "", downloads = 0
    const { run, send, state } = setup(t, (url, opts) => {
      if (opts.method === "POST") {
        if (scenario === "rejected") return new Response("provider-secret", { status: 400 })
        return fal ? { request_id: "x" } : { code: 200, data: { taskId: "x" } }
      }
      const id = scenario === "mismatch" ? "y" : "x"
      const failure = scenario === "failed"
      if (url.endsWith("/status")) return { request_id: id, status: "COMPLETED", error: failure ? "provider-secret" : null }
      if (url.endsWith("/requests/x")) return { images: [{ url: scenario }] }
      if (url.endsWith("recordInfo?taskId=x")) return { code: 200, data: { taskId: id,
        state: failure ? "fail" : "success", resultJson: JSON.stringify({ resultUrls: [scenario] }) } }
      downloads++
      throw new Error("不应访问外域")
    }, false, { FAL_KEY: "fal-key", KIE_API_KEY: "kie-key" })
    const host = fal ? "v3b.fal.media" : "tempfile.aiquickdraw.com"
    for (scenario of ["rejected", "failed", "mismatch", "https://" + host + ".example.org/image.png",
      "https://" + host + ":8080/file.png", "https://user@" + host + "/file.png", "http://" + host + "/file.png"]) {
      const task = run("ai.create", { kind: "image", prompt: "松树" })
      const ask = () => send("ai/run", { ...task, provider })
      if (scenario !== "rejected") await ask()
      assert.deepEqual(await (await ask()).json(),
        { taskId: task.taskId, status: "failed", pending: false, error: "媒体生成未完成" })
      assert.equal(state().tasks[0].status, "failed")
      assert.equal(state().balance, 30)
      assert.equal(state().reserved, 0)
    }
    assert.equal(downloads, 0)
    assert.ok(!JSON.stringify(state()).includes("provider-secret"))
  })
}
