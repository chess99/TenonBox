import assert from 'node:assert/strict'
import test from 'node:test'
import { enabled, product } from '../product.ts'
import { sql } from 'drizzle-orm'
import { fixture, person, read } from './fixtures.ts'
import { createHmac } from 'node:crypto'
import { botEndpoint } from './service-probes.ts'
import { botAuth, flush } from './outbox.ts'
import { notificationMessage, safeFacts } from './notification-text.ts'
import { write } from './db/select.ts'
import type { Delivery } from './model.ts'

const uuid = () => crypto.randomUUID()
const notificationText = (...args: Parameters<typeof notificationMessage>) => {
  const {title, lines, link} = notificationMessage(...args)
  return [title, ...lines, ...(link ? [link.text + ': ' + link.url] : [])].join('\n')
}
const site = 'https://site.example.invalid'
const env = { APP_URL: site, NOTIFY_LOCALE: 'zh-CN', FEISHU_LOCALE: 'en',
  WECOM_WEBHOOK_URL: 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=fixture',
  FEISHU_WEBHOOK_URL: 'https://open.feishu.cn/open-apis/bot/v2/hook/fixture',
  TELEGRAM_BOT_TOKEN: 'fixture', TELEGRAM_CHAT_ID: 'fixture' }

test('localized chat templates use only safe typed facts and fixed admin panels; legacy rows do not invent amounts', () => {
  const event = { eventType: 'order.refunded', eventId: uuid(), aggregateId: uuid(), occurredAt: 12345, workspaceId: uuid(), version: 1 as const,
    facts: { amount: 12001, currency: 'CNY' as const, provider: 'wechat', actorId: uuid(), actorRole: 'customer' as const } }
  const job: Delivery = { id: uuid(), operation: event.eventType, payload: event, channel: 'feishu', createdAt: 12345, status: 'pending', attempts: 0, nextAt: 0 }
  const en = notificationText(job, env)
  assert.ok(en.startsWith(product.brand + ' · '))
  for (const part of ['Full refund confirmed', 'Amount: CNY 120.01', 'Order: ' + event.aggregateId, 'Customer: ' + event.facts.actorId,
    'Payment channel: WeChat Pay', site + '/admin?section=refunds', 'Event: ' + event.eventId]) assert.ok(en.includes(part), part)
  for (const chan of ['telegram','wecom']) {
    const zh = notificationText({ ...job, channel: chan }, { ...env, TELEGRAM_LOCALE:'fr', APP_URL: site + '/ignored?token=sensitive' })
    assert.ok(zh.includes('订单已确认全额退款')); assert.ok(zh.includes(site + '/zh/admin?section=refunds'))
    assert.ok(!zh.includes('sensitive'))
  }
  const legacy = notificationText({ ...job, payload:undefined }, { APP_URL:'https://name:password@outside.invalid' })
  assert.ok(!legacy.includes('https:')); assert.ok(!legacy.includes('Amount')); assert.ok(legacy.includes(job.id))
  assert.deepEqual(safeFacts({ ...event.facts, actorId: 'some@email.invalid', orderId: 'https://remote.invalid', provider: 'secret text',
    actorRole: 'alien', amount: -1 } as unknown as typeof event.facts), {})
})

test('committed approvals and replies only; two destination languages, no raw ticket or agent inputs', {skip: !enabled('support')}, async t => {
  const sent: { url:string; value:string }[] = []
  t.mock.method(globalThis, 'fetch', async (url:string, options:RequestInit) => {
    sent.push({ url, value: String(options.body) })
    const telegram = url.startsWith('https://api.telegram.org/')
    return Response.json(telegram ? {ok:true} : {code:0, errcode:0})
  })
  const { db, store, register, execute } = await fixture({ ...env, APP_URL: "https://localhost" })
  t.after(() => db.close())
  const actor = await register(person)
  const wakes:string[][] = []
  store.policy!.afterCommit = ids => wakes.push(ids)
  // Prove that failure during SQL application, after event collection, does not issue a wake.
  await assert.rejects(write(store, async q => {
    q.repo.writes.push({ query:sql`UPDATE users SET name=name WHERE id='absent'`, expected:1 })
  }, s => { s.domain.events.push({ eventType:'ticket.open', aggregateId:uuid(), userId:actor.user.id, occurredAt:1 }) }))
  assert.equal(wakes.length, 0)
  const headers = actor.headers, secret = 'private customer narrative'
  const post = async (action:string, input:object, h:Record<string,string> = headers) => {
    const reply = await execute('actions/'+action, input, h)
    assert.equal(reply.status, 200, action)
    return await reply.json()
  }
  const { id } = await post('ticket.open', {subject:secret, body:secret})
  const h = { ...headers, 'idempotency-key': uuid() }
  await post('ticket.reply', {id, body:secret}, {...h, 'x-preview':'true'})
  await post('ticket.reply', {id, body:secret}, h)
  await post('ticket.reply', {id, body:secret}, h)
  const approvals = enabled('agents') && enabled('billing')
  const hidden = [secret, actor.user.email, person.password]
  const expected = ['新回复', 'New ticket reply', 'section=tickets', id]
  if (approvals) {
    const agent = await post('agent.create', {name:secret, scopes:['billing.checkout']})
    const ah = {authorization:'Bearer '+agent.token, 'idempotency-key':uuid()}
    await post('billing.checkout', {planId:'spark'}, {...ah, 'x-preview':'true'})
    await post('billing.checkout', {planId:'spark'}, ah)
    await post('billing.checkout', {planId:'spark'}, ah)
    hidden.push(agent.token)
    expected.push('待审批','awaiting approval','section=approvals',agent.id)
  }
  const rows = (await read(store)).deliveries
  assert.equal(rows.length, approvals ? 12 : 9)
  assert.deepEqual(rows.map(j=>j.operation).filter(op=>op==='ticket.reply' || op==='approval.pending').sort(),
    [...Array(approvals ? 3 : 0).fill('approval.pending'), ...Array(3).fill('ticket.reply')])
  for (let i=0;i<3;i++) await flush(store, env)
  assert.equal(sent.length,rows.length)
  for (const { url, value } of sent) {
    const body = JSON.parse(value)
    if (url.includes('feishu.cn/')) {
      assert.equal(body.msg_type, 'post')
      assert.ok(body.content.post.en_us.title.startsWith(product.brand + ' · '))
      assert.ok(body.content.post.en_us.content.flat().some((node: {tag:string; href?:string}) =>
        node.tag === 'a' && node.href?.startsWith('https://site.example.invalid/admin?section=')))
    } else if (new URL(url).hostname === 'qyapi.weixin.qq.com') {
      assert.equal(body.msgtype, 'markdown')
      assert.match(body.markdown.content, /^\*\*.+ · .+\*\*/m)
      assert.match(body.markdown.content, /\[前往管理后台\]\(https:\/\/site\.example\.invalid\/zh\/admin\?section=/)
    } else {
      assert.equal(body.parse_mode, 'HTML')
      assert.equal(body.link_preview_options.is_disabled, true)
      assert.match(body.text, /<a href="https:\/\/site\.example\.invalid\/zh\/admin\?section=/)
    }
  }
  const texts = sent.map(s => s.value).join(' ')
  for (const value of hidden) {
    assert.ok(!JSON.stringify(rows).includes(value)); assert.ok(!texts.includes(value))
  }
  for (const part of expected) assert.ok(texts.includes(part),part)
})

test('lost acknowledgement / expired claimant can redeliver with same event ID but cannot overwrite the new result', async t => {
  const config = { NOTIFY_WEBHOOK_URL:'https://event.invalid', NOTIFY_SECRET:'fixture' }
  const { store, db, register } = await fixture(config)
  t.after(() => db.close())
  await register()
  let accepted!: () => void, answer!: (response: Response) => void
  const started = new Promise<void>(resolve => { accepted = resolve })
  const slow = new Promise<Response>(resolve => { answer = resolve })
  const receipts:string[]=[]
  t.mock.method(globalThis, 'fetch', async (_url:string, options:RequestInit) => {
    receipts.push(String(options.body))
    if (receipts.length===1) { accepted(); return slow }
    return new Response(null,{status:204})
  })
  const old = flush(store,config)
  await started
  await flush(store,config)
  assert.equal(receipts.length,1)
  const job=(await read(store)).deliveries[0]
  await db.atomic([{query:sql`UPDATE outbox_deliveries SET next_at=0 WHERE id=${job.id}`,expected:1}])
  await flush(store,config)
  answer(new Response(null,{status:503})); await old
  assert.equal(receipts.length,2); assert.equal(receipts[0],receipts[1])
  const delivered=(await read(store)).deliveries[0]
  assert.equal(delivered.id,job.id); assert.equal(delivered.status,'sent'); assert.equal(delivered.attempts,1)
})

test('Lark and Feishu use independent regional bot addresses and fresh protocol signatures', async () => {
  const now=1712345678000, token='synthetic-signing-secret'
  const signed=await botAuth(token,now)
  assert.deepEqual(signed,{timestamp:'1712345678',sign:createHmac('sha256','1712345678\n'+token).update('').digest('base64')})
  assert.notEqual((await botAuth(token,now+1000)).sign,signed.sign)
  assert.deepEqual(await botAuth(undefined,now),{})
  for(const [channel,host] of [['lark','open.larksuite.com'],['feishu','open.feishu.cn']] as const) {
    const path='/open-apis/bot/v2/hook/test-key'
    assert(botEndpoint(channel,'https://'+host+path))
    for(const url of ['https://'+host+'.invalid'+path,'https://'+host+'@invalid.test'+path,
      'https://'+host+path+'?key=other','http://'+host+path,'https://'+host+path+'/../else'])
      assert(!botEndpoint(channel,url))
  }
})
