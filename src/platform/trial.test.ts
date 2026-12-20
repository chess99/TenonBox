import assert from 'node:assert/strict'
import { test } from 'node:test'
import { sql } from 'drizzle-orm'
import { fixture, other, person } from './fixtures.ts'
import { enabled } from '../product.ts'

test('试用按账户领取，撤销不追回已用或已预占积分，不扰动后来的付费订阅', { skip: !enabled('billing') }, async t => {
  const { db, execute, register } = await fixture()
  t.after(() => db.close())
  const admin = await register(), user = await register(other), outsider = await register({ ...person, email: 'third@example.org' })
  const call = (owner: typeof user | null, name: string, input: object = {}, headers = {}) =>
    execute('actions/' + name, input, { ...owner?.headers, ...headers })
  const ok = async (owner: typeof user, name: string, input: object = {}) => {
    const r = await call(owner, name, input); assert.equal(r.status, 200, name + ': ' + await r.clone().text()); return r.json()
  }
  const userId = user.user.id
  const issue = { userId, planId: 'studio-month', memberDays: 3 }
  assert.equal((await call(null, 'trial.invite', issue)).status, 401)
  assert.equal((await call(user, 'trial.invite', issue)).status, 403)
  const { trialId: id } = await ok(admin, 'trial.invite', issue)
  assert.equal((await call(outsider, 'trial.accept', { id })).status, 404)
  assert.equal((await call(user, 'my.rights', { userId: outsider.user.id })).status, 400)
  assert.equal((await call(outsider, 'billing.rights', { userId })).status, 403)
  assert.equal((await ok(outsider, 'my.rights')).items.some((v: { id: string }) => v.id === id), false)
  assert.equal((await call(admin, 'trial.invite', issue)).status, 409)
  if (enabled('agents')) {
    const { token } = await ok(user, 'agent.create', { name: 'tests', scopes: ['trial.accept', 'my.rights'], expiresInDays: 1 })
    assert.equal((await call(null, 'trial.accept', { id }, { authorization: 'Bearer ' + token })).status, 403)
  }
  await ok(user, 'trial.accept', { id })
  const rights = await ok(user, 'my.rights')
  assert.deepEqual(rights.items.filter((v: {id: string}) => v.id === id).map((v: {kind: string}) => v.kind).sort(), ['invite','trial'])
  assert(!JSON.stringify(rights).includes(other.email))
  let spent = 0, held = 0, pending
  if (enabled('ai')) {
    const job = await ok(user, 'ai.create', { kind: 'image', prompt: '样本', style: 'poster' })
    await ok(user, 'ai.finish', { taskId: job.taskId, success: true })
    pending = await ok(user, 'ai.create', { kind: 'image', prompt: '样本', style: 'poster' })
    spent = held = 4
  }
  const order = await ok(user, 'billing.checkout', { planId: 'studio-year' })
  await ok(user, 'billing.pay', { orderId: order.orderId })
  const state = async () => (await (await execute('state', undefined, user.headers)).json()).data
  const before = await state()
  assert.equal((await call(admin, 'trial.revoke', { userId: outsider.user.id, id })).status, 404)
  const result = await ok(admin, 'trial.revoke', { userId, id })
  assert.equal(result.recovered, 300 - spent - held)
  assert.equal((await call(admin, 'trial.revoke', { userId, id })).status, 409)
  if (enabled('ai') && pending) await ok(user, 'ai.finish', { taskId: pending.taskId, success: false })
  const after = await state()
  assert.equal(after.balance, before.balance - result.recovered)
  assert.deepEqual(after.subscription, before.subscription)
  assert.deepEqual(after.orders, before.orders)
  assert.equal(after.membership, null)
  assert.equal((await call(admin, 'trial.invite', issue)).status, 409)
  const audit = await db.unit(tx => tx.rows(sql`SELECT operation FROM audit_logs WHERE operation LIKE ${'trial.%.' + id}`))
  assert.deepEqual(audit.map(a => a.operation).sort(), ['trial.accept.', 'trial.invite.', 'trial.revoke.'].map(a => a + id).sort())
})

test('兑换批次预览只返回安全额度、上限不按去重账户折减', { skip: !enabled('billing') }, async t => {
  const { db, register, execute } = await fixture()
  t.after(() => db.close())
  const admin = await register(), args = { amount: 20, count: 10, limit: 50, days: 1 }
  const call = (x: object, preview = false) => execute('actions/redeem.create', x, { ...admin.headers, ...(preview && { 'x-preview': 'true' }) })
  const preview = await (await call(args, true)).json()
  assert.deepEqual(preview.result, {})
  assert.deepEqual(preview.quote.gross, { claims: 500, credits: 10000, memberDays: 0, cap: 1000000, daysCap: 36500 })
  assert.equal((await call({ ...args, amount: 2001 })).status, 400)
  assert.equal((await call({ ...args, expectedCredits: 21 })).status, 409)
  assert.equal((await call({ planId: 'studio-month', memberDays: 367, count: 100, limit: 1, days: 5 })).status, 400)
  const rows = await db.unit(tx => tx.rows(sql`SELECT count(*) AS n FROM redeem_codes`))
  assert.equal(rows[0].n, 0)
})

test('邀请不预先发放权益，过期或领前开通会员均不能激活，撤销待领取邀请不影响钱包', { skip: !enabled('billing') }, async t => {
  const { db, execute, register } = await fixture()
  t.after(() => db.close())
  const admin = await register(), client = await register(other), userId = client.user.id
  const post = (ctx: typeof admin, n: string, args: object) => execute('actions/' + n, args, ctx.headers)
  const invite = async () => {
    const r = await post(admin, 'trial.invite', { userId, planId: 'studio-month', memberDays: 1 })
    assert.equal(r.status, 200); return (await r.json()).trialId
  }
  const first = await invite()
  await db.unit(tx => tx.apply([{query: sql`UPDATE trial_invitations SET invite_until=1 WHERE id=${first}`, expected: 1}]))
  assert.equal((await post(client, 'trial.accept', {id: first})).status, 409)
  const id = await invite()
  const checkout = await post(client, 'billing.checkout', { planId: 'studio-month' })
  await post(client, 'billing.pay', {orderId: (await checkout.json()).orderId})
  assert.equal((await post(client, 'trial.accept', {id})).status, 409)
  assert.deepEqual(await (await post(admin, 'trial.revoke', {id, userId})).json(), { trialId: id, recovered: 0 })
  assert.equal((await db.unit(tx => tx.rows(sql`SELECT id FROM credit_batches WHERE id=${id}`))).length, 0)
})
