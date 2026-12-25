import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { checkMessages } from '../../scripts/check-messages.mjs'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { sql } from 'drizzle-orm'
import { DomainError, failure, message, renderMessage } from '../contracts/messages.ts'
import { enabled } from '../product.ts'
import { fixture, other } from './fixtures.ts'
import { errorText, localizedResults } from './request-locale.ts'

test('结构化文案只解释已登记的字段，保留用户内容和动态参数', () => {
  const name = '特殊 ${name} / $1 产品 👍'
  const created = message('order.created', { name })
  assert.equal(renderMessage(created, 'en'), 'Created an order for ' + name + '.')
  assert.equal(renderMessage(created, 'zh'), '创建 ' + name + ' 订单')
  const zero = message('membership.granted', { name, days: 7, amount: 0 })
  assert.equal(renderMessage(zero, 'en'), 'Received 7 days of ' + name + ' membership.')
  const mixed = message('task.failed', { withdrawn: 3, expired: 2 })
  assert.match(renderMessage(mixed, 'en')!, /3 credits.+2 had expired/)
  assert.equal(renderMessage(mixed, 'zh'), '任务失败，3 点所属订单已退款，2 点已到期')
  const title = message('title.welcome')
  const rights = { items: [{ kind: 'gift', label: title }, { kind: 'grant', label: message('ledger.note', { name: title }) }] }
  localizedResults('my.rights', rights, 'en')
  assert.deepEqual(rights.items.map(row => row.label), [title, title])
  assert.equal(errorText(message('input.invalid', { name:'email' }), 'en'), 'Invalid value for email.')
  assert.equal(errorText(message('input.invalid', { name:'email' }), 'zh'), '参数 email 格式不正确')
  assert.equal(renderMessage('{"code":"__proto__"}','en'), undefined)
  const invalid = new DomainError(failure('error.order.settled'),409)
  assert.equal(invalid.code,'error.order.settled')
  assert.equal(errorText(invalid.payload,'en'), 'This order has already been settled.')
  assert.equal(errorText(invalid.payload,'zh'), '订单已结算')
})

test('同一份积分和通知数据可按请求切换语言，操作员备注不做推断', { skip: !enabled('billing') }, async t => {
  const { db, register, execute } = await fixture()
  t.after(() => db.close())
  const owner = await register(), buyer = await register(other)
  const userId = buyer.user.id, note = '注册赠送'
  const grant = await execute('actions/credits.grant', { userId, amount: 27, reason: note }, owner.headers)
  assert.equal(grant.status, 200, await grant.clone().text())
  const [entry] = await db.read(rows => rows(sql`SELECT body FROM timeline_events WHERE user_id=${userId} AND
    json_extract(context_json, '$.kind')='credits.granted'`))
  assert.deepEqual(JSON.parse(String(entry.body)), { code:'credits.granted', params:{ amount:27 } })
  const [record] = await db.read(rows => rows(sql`SELECT reason FROM credit_ledger WHERE amount=27 AND user_id=${userId}`))
  assert.deepEqual(JSON.parse(String(record.reason)), { code:'ledger.note', params:{ name:note } })
  for (const lang of ['en','zh'] as const) {
    const headers = { ...buyer.headers, 'x-tenon-language':lang }
    const request = async (path:string) => (await execute('actions/my.'+path, {}, headers)).json()
    const text = lang === 'zh' ? '管理员发放了 27 点积分' : 'Administrator granted 27 credits.'
    const title = lang === 'zh' ? '积分到账' : 'Credits received'
    const timeline = await request('timeline')
    assert.ok(timeline.items.some((row:{body:string}) => row.body === text))
    const notifications = await request('notifications')
    assert.ok(notifications.items.some((row:{body:string;title:string}) => row.body === text && row.title === title))
    const ledger = await request('ledger')
    assert.equal(ledger.items.find((row:{amount:number}) => row.amount === 27).reason, note)
  }
})

test('参数约束错误在 HTTP 边界渲染为请求语言，不返回内部消息 JSON', async t => {
  const { db, register, execute } = await fixture()
  t.after(() => db.close())
  const { headers } = await register()
  for (const language of ['zh','en']) {
    const response = await execute('actions/my.timeline', {limit:101}, { ...headers,'x-tenon-language':language })
    assert.equal(response.status,400)
    assert.equal((await response.json()).error, language === 'zh' ? '参数 limit 格式不正确' : 'Invalid value for limit.')
  }
})


test('静态提示门禁解析别名、常量、三元和失败返回值，跳过用户输入及同名数据库约束', t => {
  const root = mkdtempSync(join(tmpdir(),'tenon-messages-'))
  t.after(() => rmSync(root, {recursive:true,force:true}))
  const put = (name:string, body:string) => {
    const path = join(root,'src',name)
    mkdirSync(dirname(path), {recursive:true})
    writeFileSync(path, body)
  }
  const catalog = (extraZh = '', extraEn = '') => put('platform/server-messages.ts',
    `export const english = {"登录失败":"Sign-in failed"${extraZh}}
     export const chinese = {"Try again":"请重试"${extraEn}}`)
  catalog()
  put('platform/login.ts', `import {check as validate} from './model.ts'
import {HttpError as Denied} from './storage.ts'
const note = '账号丢失'
function request(note: string) { validate(false, note) }
validate(false, condition ? '登录失败' : note)
throw new Denied(401, detail ?? 'Try again')
class Expired extends Denied { constructor() { super(401, 'Session expired') } }
`)
  put('providers/custom.ts', `import {ensure} from './http.ts'
ensure(false, ready ? '登录失败' : '未填写密钥')
ensure(false, request.body)`)
  put('modules/reviews/store.ts', `import {check} from '../../platform/model.ts'
check(ready, error.message)
const result = {error: 'Review failed'}`)
  put('platform/outbox.ts', `async function send() { return ok ? undefined : 'Delivery failed' }
function protocol() { return 'not-a-message' }`)
  put('modules/reviews/schema.sqlite.ts', `import { check } from './columns.sqlite.ts'
check('name', 'not-a-message')`)
  put('platform/unused.test.ts', `throw new HttpError(409, 'Ignored sample')`)
  const {errors,checked} = checkMessages(root)
  assert.equal(checked,7)
  assert.equal(errors.length,5)
  const failures=errors.join('\n')
  assert.match(failures,/platform\/login\.ts:5 缺少英文译文/)
  assert.match(failures,/platform\/login\.ts:7 缺少中文译文/)
  assert.match(failures,/providers\/custom\.ts:2 缺少英文译文/)
  assert.match(failures,/modules\/reviews\/store\.ts:3 缺少中文译文/)
  assert.match(failures,/platform\/outbox\.ts:1 缺少中文译文/)
  catalog(',"账号丢失":"Account missing","未填写密钥":"Missing key"',
    ',"Session expired":"会话过期","Review failed":"评价失败","Delivery failed":"投递失败"')
  assert.deepEqual(checkMessages(root),{checked:7,errors:[]})
  catalog(',"登录失败":"Duplicated"')
  assert.match(checkMessages(root).errors.join('\n'),/重复的静态文案/)
})

test('通知失败和 HTTP MCP 权限错误按请求语言呈现', {skip:!enabled('agents')}, async t => {
  const { db, register, execute } = await fixture()
  t.after(() => db.close())
  const owner = await register()
  const { token } = await (await execute('actions/agent.create',
    {name:'Read only',scopes:['my.timeline']},owner.headers)).json()
  for (const lang of ['en','zh'] as const) {
    const payload = {items:[{lastError:'Email was not accepted'}]}
    localizedResults('delivery.list',payload,lang)
    assert.equal(payload.items[0].lastError, lang === 'zh' ? '邮件服务未接收邮件' : 'Email was not accepted')
    const response = await execute('mcp',{jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'admin.read',arguments:{}}},
      {authorization:'Bearer '+token,'x-tenon-language':lang})
    assert.equal(response.status,200)
    const {result} = await response.json()
    assert.equal(result.isError,true)
    assert.equal(result.content[0].text,lang === 'zh' ? '当前凭据无权执行此操作' : 'Operation unavailable for this credential.')
  }
})
