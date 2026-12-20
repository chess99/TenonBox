// 使用 Wrangler 自带的打包器和 workerd，所有外发请求只能进入本机的合成商户。
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'

const fromWrangler = createRequire(import.meta.resolve('wrangler'))
const { build } = fromWrangler('esbuild')
const { Miniflare, convertV4MiniflareOptions } = fromWrangler('miniflare')
const cfg = JSON.parse(readFileSync('wrangler.jsonc', 'utf8'))
const { outputFiles: [worker] } = await build({
  entryPoints: [cfg.main], bundle: true, platform: 'browser', format: 'esm', target: 'es2022', write: false,
})
const origin = 'https://shop.example.invalid'
const observed = []
let redirect = true, expectedOrder
const mf = new Miniflare(convertV4MiniflareOptions({
  script: worker.text, modules: true, host: '127.0.0.1', cf: false,
  compatibilityDate: cfg.compatibility_date, compatibilityFlags: cfg.compatibility_flags,
  d1Databases: { DB: 'isolated-worker-payments' }, d1Persist: false,
  bindings: { APP_URL: origin, PAYMENT_TEST_MODE: 'true', STRIPE_SECRET_KEY: 'fixture-key', STRIPE_WEBHOOK_SECRET: 'fixture-hook' },
  async outboundService(request) {
    const url = new URL(request.url)
    observed.push(request.method + ' ' + url.origin + url.pathname)
    if (url.href !== 'https://api.stripe.com/v1/checkout/sessions' || request.method !== 'POST')
      return new Response('unexpected destination', { status: 503 })
    const form = new URLSearchParams(await request.text())
    assert.equal(form.get('client_reference_id'), expectedOrder)
    assert.equal(form.get('line_items[0][price_data][unit_amount]'), '900')
    return redirect ? Response.redirect('https://other.example.invalid/not-a-merchant', 307)
      : Response.json({ id: 'cs_fixture', url: 'https://checkout.stripe.com/c/pay/fixture' })
  },
}))
try {
  let cookie = ''
  const post = async (path, input) => {
    const response = await mf.dispatchFetch(origin + '/api/' + path, {
      method: 'POST', headers: { origin, cookie, 'content-type': 'application/json', 'idempotency-key': randomUUID() },
      body: JSON.stringify(input),
    })
    if (response.headers.has('set-cookie')) cookie = response.headers.get('set-cookie').split(';')[0]
    return { status: response.status, body: await response.json() }
  }
  const registration = await post('auth/register', { name: '买家', email: 'buyer@example.invalid', password: randomUUID() })
  assert.equal(registration.status, 200)
  for (const returnRedirect of [true, false]) {
    redirect = returnRedirect
    const order = await post('actions/billing.checkout', { planId: 'spark' })
    assert.equal(order.status, 200)
    expectedOrder = order.body.orderId
    const session = await post('payments/stripe/session', { orderId: expectedOrder })
    if (redirect) assert.equal(session.status, 502)
    else {
      assert.equal(session.status, 200, JSON.stringify(session))
      assert.equal(session.body.url, 'https://checkout.stripe.com/c/pay/fixture')
    }
  }
  assert.deepEqual(observed, Array(2).fill('POST https://api.stripe.com/v1/checkout/sessions'))
  console.log('workerd + D1：正式模式的付款入口可创建合成结账会话；307 被拒绝，未向新地址转发。')
} finally { await mf.dispose() }
