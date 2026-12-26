import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { creemRefundReply } from './creem-refund.ts'

const tx = { id: 'tx_fixture', paid: 6600, currency: 'PLN' }
const parse = (status: number, body: object) => creemRefundReply(Response.json(body, { status }), tx)

test('Creem 拒绝退款时只保留受控原因、状态码和合法追踪号', async () => {
  const traceId = randomUUID()
  for (const detail of [
    { message: ['Bad Request', 'Insufficient available balance for refund'] },
    { message: 'Your store does not have enough funds to issue this refund.' },
    { message: 'You don’t have sufficient available balance' },
    { message: 'Refund amount exceeds the available balance.' },
    { code: 'INSUFFICIENT_BALANCE' },
    { code: 'insufficientFunds' },
    { error: 'Available balance is too low' },
  ]) {
    const reply = await parse(400, { status: 400, trace_id: traceId, ...detail, email: 'private@example.invalid' })
    assert.deepEqual(reply, { state: 'failed', reply: { reason: 'insufficient_balance', httpStatus: 400, traceId } })
  }
  for (const [status, reason] of [[401, 'access_denied'], [403, 'access_denied'], [404, 'not_found'], [400, 'rejected']] as const) {
    const reply = await parse(status, { message: ['private@example.invalid'], trace_id: 'secret' })
    assert.deepEqual(reply, { state: 'failed', reply: { reason, httpStatus: status } })
  }
  for (const status of [408, 409, 429, 500, 503]) {
    assert.deepEqual(await parse(status, { message: 'Insufficient balance' }), { state: 'unknown', reply: { httpStatus: status } })
  }
  assert.equal((await creemRefundReply(new Response('<html>error</html>', { status: 400 }), tx))?.state, 'unknown')
  assert.equal((await parse(400, { transaction_id: 'other', message: 'Insufficient balance' }))?.state, 'unknown')
})

test('Creem 受理回执必须匹配原交易和实付币种金额，提交成功仍需独立确认', async () => {
  const fields = { transaction_id: tx.id, amount: tx.paid, currency: tx.currency }
  for (const [status, expected, reason] of [
    ['pending', 'pending'], ['requiresAction', 'review', 'requires_action'], ['failed', 'failed'],
    ['canceled', 'failed', 'canceled'], ['succeeded', 'pending', 'confirming'],
  ]) {
    const result = await parse(200, { ...fields, status })
    assert.equal(result?.state, expected)
    assert.equal(result?.reply.reason, reason)
  }
  for (const change of [{ transaction_id: 'other' }, { amount: 1650 }, { currency: 'USD' }, { status: 'unexpected' }])
    assert.equal(await parse(200, { ...fields, status: 'failed', ...change }), undefined)
})
