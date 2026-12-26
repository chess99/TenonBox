import { enabled } from '../src/product.ts'
import { bootstrapD1 } from '../src/platform/db/bootstrap.ts'
// 用真实 workerd 入口、隔离的本地 D1 和禁止外连的虚拟商户测试不确定退款。
import assert from 'node:assert/strict'
import { createHmac, randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { resolve, dirname, join } from 'node:path'

if (!enabled('billing')) {
  console.log('SKIP 未启用计费，跳过 Worker 支付与退款专项')
  process.exit(0)
}

const { Miniflare, convertV4MiniflareOptions } = await import('miniflare')

const site = 'https://shop.example.invalid'
const data = resolve('.data')
const amount = 900, operatorEmail = 'operator@example.invalid'
const chargeId = 'ch_fixture', intentId = 'pi_fixture', sessionId = 'cs_fixture', refundId = 're_fixture'
const hookSecret = 'synthetic-hook-' + randomUUID()
let mf, orderId, refundBody, allowRead = true, redirect = true
const requests = [], unexpected = []
const json = value => Response.json(value)
const charge = () => ({ id: chargeId, object: 'charge', amount, currency: 'usd', payment_intent: intentId,
  paid: true, captured: true, amount_captured: amount, status: 'succeeded',
  refunded: !!refundBody, amount_refunded: refundBody ? amount : 0, livemode: false })
const session = () => ({ id: sessionId, object: 'checkout.session', currency: 'usd', amount_total: amount,
  mode: 'payment', payment_status: 'paid', status: 'complete', payment_intent: intentId, client_reference_id: orderId, livemode: false })

async function merchant(req) {
  const url = new URL(req.url), path = url.pathname
  const bad = () => { unexpected.push(req.method + ' ' + url.origin + path); return new Response('unmatched fixture', { status: 503 }) }
  requests.push(req.method + ' ' + path)
  if (url.origin !== 'https://api.stripe.com') return bad()
  if (req.method === 'POST' && path === '/v1/checkout/sessions') {
    const form = new URLSearchParams(await req.text())
    assert.equal(form.get('client_reference_id'), orderId)
    if (redirect) return Response.redirect('https://other.example.invalid/rejected', 307)
    return json({ id: sessionId, url: 'https://checkout.stripe.com/c/pay/synthetic' })
  }
  if (req.method === 'GET' && !allowRead) return new Response('offline', { status: 503 })
  if (req.method === 'GET' && path === '/v1/account') return json({ id: 'acct_fixture', object: 'account' })
  if (req.method === 'GET' && path === '/v1/checkout/sessions/' + sessionId) return json(session())
  if (req.method === 'GET' && path === '/v1/payment_intents/' + intentId)
    return json({ id: intentId, object: 'payment_intent', status: 'succeeded', amount, amount_received: amount,
      currency: 'usd', latest_charge: charge(), livemode: false, metadata: { orderId } })
  if (req.method === 'GET' && path === '/v1/charges/' + chargeId) return json(charge())
  if (req.method === 'GET' && path === '/v1/refunds') return json({ object: 'list', has_more: false, data: refundBody ? [refundBody] : [] })
  if (req.method === 'GET' && path === '/v1/refunds/' + refundId && refundBody) return json(refundBody)
  if (req.method === 'POST' && path === '/v1/refunds') {
    assert(!refundBody, '不应出现第二次 POST，即使商户幂等也不应重新提交')
    const form = new URLSearchParams(await req.text())
    assert.ok(req.headers.get('idempotency-key'), '渠道写请求应有幂等键')
    assert.equal(Number(form.get('amount')), amount)
    assert.ok(form.get('charge') === chargeId || form.get('payment_intent') === intentId)
    const metadata = Object.fromEntries([...form].filter(([k]) => k.startsWith('metadata[')).map(([k,v]) => [k.slice(9,-1),v]))
    refundBody = { object: 'refund', id: refundId, amount, currency: 'usd', status: 'succeeded',
      charge: chargeId, payment_intent: intentId, metadata, livemode: false }
    allowRead = false
    // 商户已写入成功，本次响应丢失，且同次请求内无法再读回。
    return new Response('gateway lost merchant response', { status: 502 })
  }
  return bad()
}

const server = resolve('.output-worker/server')
const config = JSON.parse(readFileSync(join(server,'wrangler.json'), 'utf8'))
const outputModules = [config.main, ...readdirSync(server,{recursive:true}).filter(file =>
  !file.startsWith('.') && file !== config.main && file.endsWith('.mjs'))].map(file =>
  ({type:'ESModule',path:join(server,file),contents:readFileSync(join(server,file),'utf8')}))
mkdirSync(data, { recursive: true })
const dir = mkdtempSync(join(data, 'worker-refund-'))
async function openWorker(paused = false) {
  mf = new Miniflare(convertV4MiniflareOptions({
    modulesRoot:server, modules:outputModules, compatibilityDate: config.compatibility_date, compatibilityFlags: config.compatibility_flags,
    cf: false, host: '127.0.0.1', d1Databases: { DB: 'worker-refund' }, resourcePersistencePath: dir,
    outboundService: merchant, bindings: { TENON_SALES_PAUSED: String(paused), BETTER_AUTH_SECRET:hookSecret+hookSecret, APP_URL: site, PAYMENT_TEST_MODE: 'true',
      STRIPE_SECRET_KEY: 'synthetic-test-key', STRIPE_WEBHOOK_SECRET: hookSecret, ADMIN_EMAIL: operatorEmail },
  }))
  await mf.ready
  await bootstrapD1(await mf.getD1Database('DB'), 'production')
}
function browser() {
  let cookie = ''
  return async (path, body, extra = {}) => {
    const response = await mf.dispatchFetch(site + '/api/' + path, { method: body ? 'POST' : 'GET',
      headers: { origin: site, cookie, 'content-type': 'application/json', 'idempotency-key': randomUUID(), ...extra },
      body: body && JSON.stringify(body) })
    if (response.headers.has('set-cookie')) cookie = response.headers.get('set-cookie').split(';')[0]
    return { status: response.status, body: await response.json() }
  }
}
async function ok(promise) {
  const reply = await promise
  assert.equal(reply.status, 200, JSON.stringify(reply))
  return reply.body
}

try {
  await openWorker()
  const admin = browser(), buyer = browser(), guest = browser()
  const account = (name, email) => ({ name, email, password: randomUUID() })
  const operator = await ok(admin('auth/register', account('运营', operatorEmail)))
  // 仅在此全新合成绑定内为已注册的操作员设置已核验身份，不投递邮件。
  const db = await mf.getD1Database('DB')
  await db.prepare("UPDATE users SET verified=1,verified_at=created_at, role='admin' WHERE id=?").bind(operator.user.id).run()
  const adminState = await ok(admin('state'))
  assert.equal(adminState.sandbox, false)
  assert.equal(adminState.user.role, 'admin')
  const buyerAccount = await ok(buyer('auth/register', { ...account('买家', 'buyer@example.invalid'), ref: adminState.data.referralCode }))
  assert.notEqual(operator.user.id, buyerAccount.user.id)
  const original = (await ok(buyer('state'))).data.balance
  const blocked = await ok(buyer('actions/billing.checkout', { planId: 'spark' }))
  orderId = blocked.orderId
  assert.equal((await buyer('payments/stripe/session', { orderId })).status, 502)
  assert.deepEqual(requests, ['POST /v1/checkout/sessions'], '不能跟随商户重定向到别的主机')
  redirect = false
  const order = await ok(buyer('actions/billing.checkout', { planId: 'spark' }))
  orderId = order.orderId
  await ok(buyer('payments/stripe/session', { orderId }))
  // 在渠道结账已发起后暂停新订单，原商户仍可送达回执。
  await mf.dispose()
  mf = undefined
  await openWorker(true)
  assert.equal((await buyer('actions/billing.checkout', { planId:'spark' })).status, 409)
  const pending = (await ok(admin('actions/site.health',{}))).sales.pendingOrders
  assert(pending > 0)
  const raw = { id: 'evt_fixture', type: 'checkout.session.completed', livemode: false, data: { object: session() } }
  const t = Math.floor(Date.now() / 1000)
  const sig = createHmac('sha256', hookSecret).update(t + '.' + JSON.stringify(raw)).digest('hex')
  await ok(guest('payments/stripe/webhook', raw, { 'stripe-signature': 't=' + t + ',v1=' + sig }))
  await ok(guest('payments/stripe/webhook', raw, { 'stripe-signature': 't=' + t + ',v1=' + sig }))
  assert.equal((await ok(admin('actions/site.health',{}))).sales.pendingOrders, pending-1)
  const paid = (await ok(buyer('state'))).data
  assert.equal(paid.balance, original + 100)
  assert.equal(paid.orders.find(o => o.id === orderId).status, 'paid')
  if (enabled('affiliate')) assert.equal((await ok(admin('state'))).data.affiliate.available, 180)

  const refund = (actor, action) => actor('payments/stripe/refund', { orderId, action, ...(action === 'submit' && { period: 'withdraw' }) })
  const calls = requests.length
  for (const actor of [guest, buyer]) {
    const { status } = await refund(actor, 'submit')
    assert.ok([401,403].includes(status), '退款只能由运营管理员发起：' + status)
  }
  assert.equal(requests.length, calls, '无权尝试不得访问渠道')
  const attempt = await refund(admin, 'submit')
  assert.equal(attempt.status, 200); assert.equal(attempt.body.state, 'unknown')
  assert.ok(refundBody, '商户已接受唯一一次退款，响应在传输中失败：' + JSON.stringify(attempt))
  assert.equal((await ok(buyer('state'))).data.balance, original + 100, '未知不能先撤权益')
  if (enabled('affiliate')) assert.equal((await ok(admin('state'))).data.affiliate.available, 180, '未知不能先撤佣金')
  // 在不保留内存缓存和租约对象的全新 workerd 实例中打开原 D1。
  await mf.dispose()
  mf = undefined
  await openWorker(true)
  assert.equal((await ok(admin('actions/site.health',{}))).sales.refundsToReview,1)
  assert.equal((await ok(admin('state'))).user.id, operator.user.id, '重启后仍是原绑定和会话')
  await refund(admin, 'submit')
  assert.equal(requests.filter(v => v === 'POST /v1/refunds').length, 1)
  allowRead = true
  const verified = await ok(refund(admin, 'check'))
  assert.equal(verified.state, 'succeeded'); assert.equal(verified.refundId, refundId)
  assert.equal((await ok(admin('actions/site.health',{}))).sales.refundsToReview,0)
  const corrected = (await ok(buyer('state'))).data
  assert.equal(corrected.orders.find(o => o.id === orderId).status, 'refunded')
  assert.equal(corrected.balance, original)
  if (enabled('affiliate')) assert.equal((await ok(admin('state'))).data.affiliate.available, 0)
  await ok(refund(admin, 'check'))
  assert.deepEqual((await ok(buyer('state'))).data.ledger, corrected.ledger)
  assert.equal(requests.filter(v => v === 'POST /v1/refunds').length, 1)
  assert.deepEqual(unexpected, [], '未声明的出网路径始终拒绝')
  console.log('workerd + 持久 D1：停卖后迟到与重复回执、权限拒绝、退款回包丢失、停机重启、查回与账本幂等已通过。渠道退款 POST 共 1 次。')
} finally {
  try { await mf?.dispose() } finally {
    assert.equal(dirname(dir), data)
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
}
