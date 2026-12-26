// 黑箱验收。仅对空白本机沙盒运行，测试数据留在指定实例中便于复核。
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { enabled } from '../src/product.ts'
import { operationOwners } from '../src/contracts/modules.ts'

const requires = (...features) => ({ skip: !features.every(enabled) })

const url = new URL(process.env.TENON_TEST_URL || 'http://127.0.0.1:5173')
assert(['127.0.0.1','localhost','[::1]'].includes(url.hostname))
const run = randomUUID().slice(0, 10)
const member = (token) => {
  let cookie = ''
  async function request(path, input, options = {}) {
    const headers = { origin: url.origin, ...options.headers }
    if (path === 'mcp') headers.accept = 'application/json, text/event-stream'
    if (cookie) headers.cookie = cookie
    if (token) headers.authorization = 'Bearer ' + token
    if (input !== undefined) {
      headers['content-type'] = 'application/json'
      headers['idempotency-key'] = options.key || randomUUID()
    }
    const res = await fetch(new URL('/api/' + path, url), {
      method: input === undefined ? 'GET' : 'POST', headers, body: JSON.stringify(input),
      signal: AbortSignal.timeout(30000), redirect: 'error'
    })
    const value = res.headers.get('set-cookie')
    if (value) cookie = value.split(';')[0]
    if (options.media) return res
    const data = await res.json()
    if (options.reject) {
      assert(res.status >= 400 && res.status < 500, path + ' 应被拒绝，实际 ' + res.status)
    } else {
      assert(res.ok, path + ' ' + res.status + ' ' + data?.error)
    }
    return data
  }
  return {
    request, state: () => request('state'),
    do: (name, input = {}, opts) => request('actions/' + name, input, opts),
    signup: (name, ref) => request('auth/register', {name, ref, email:name + run + '@example.org', password: randomUUID()})
  }
}
const admin = member(), buyer = member(), visitor = member()
const reject = {reject:true}
const read = async () => (await buyer.state()).data

test('TenonBox • 本机独立验收', async t => {
  assert.equal((await visitor.state()).sandbox, true, '仅支持本机沙盒')
  const registration = await admin.signup('operator')
  const owner = (await admin.state()).user
  assert.equal(owner?.role, 'admin', '使用新建的空白数据库')
  await buyer.signup('buyer',(await admin.state()).data.referralCode)
  const user = (await buyer.state()).user
  assert.equal(user.role, 'user')
  await t.test('管理概要不含明细，分页总数和跨页边界一致', async () => {
    const state=await admin.state()
    const summary=state.data.admin
    assert.deepEqual(Object.keys(summary).sort(),enabled('billing') ? ['funnel','overview','plans'] : ['funnel','overview'])
    for(const key of ['users','orders','tickets','withdrawals','submissions','timeline','codes','deliveries','approvals','audit','agents','roles']){
      assert(!(key in state.admin))
    }
    assert.equal(summary.funnel.registered,2)
    assert.equal(summary.overview.days.length,7)
    assert.equal(summary.overview.days.reduce((n,d)=>n+d.accounts,0),2)
    assert.deepEqual(await admin.do('admin.read'),summary)
    for(const op of ['admin.users','admin.accounts','audit.list']){
      const query=op==='audit.list'?'auth.register':undefined
      const first=await admin.do(op,{query,limit:1})
      const next=await admin.do(op,{query,limit:1,offset:1})
      assert.equal(first.total,2)
      assert.equal(next.total,2)
      assert.equal(first.items.length,1)
      assert.equal(next.items.length,1)
      assert.notEqual(first.items[0].id,next.items[0].id)
      assert.deepEqual((await admin.do(op,{query,offset:2})).items,[])
    }
  })
  await t.test('站点设置即时生效，拒绝旧版表单且不在匿名页面泄漏草稿', async () => {
    const endpoint = 'admin/site-presentation'
    await admin.request(endpoint, undefined, reject)
    await admin.request('auth/verify', { token:new URL(registration.previewUrl, url).searchParams.get('token') })
    const original = await admin.request(endpoint)
    const values = { ...original.values, brand:'Field Notes', discoveryLocale:'zh-CN', noticeZh:'未公开的排期', noticeEn:'Unpublished timetable' }
    const save = data => admin.request(endpoint, { revision:original.revision, values:data }, {media:true})
    const writers = await Promise.all([save(values),save(values)])
    assert.deepEqual(writers.map(r=>r.status).sort(),[200,409])
    assert.equal((await admin.request(endpoint)).values.brand,'Field Notes')
    await visitor.request(endpoint, undefined, reject)
    await buyer.request(endpoint, undefined, reject)
    const guest = await visitor.state()
    assert.equal(guest.site.brand,'Field Notes')
    assert(!JSON.stringify(guest).includes(values.noticeZh))
    const html = await (await fetch(new URL('/zh/help',url))).text()
    assert(html.includes('Field Notes'))
    assert(!html.includes(values.noticeEn))
    const rev = (await admin.request(endpoint)).revision
    await admin.request(endpoint, {revision:rev, values:{...values, noticeLive:true}})
    assert.equal((await visitor.state()).site.notice.zh,values.noticeZh)
    await admin.request(endpoint, {revision:rev+1, values:original.values})
    assert(!('notice' in (await visitor.state()).site))
  })
  await t.test('访客、普通用户、系统操作边界', async () => {
    assert.equal((await visitor.state()).user, null)
    assert(!(await buyer.state()).admin)
    assert(!(await read()).admin)
    await visitor.do('ai.create', {kind:'image',prompt:'forest'},reject)
    await buyer.do('credits.grant', {userId:user.id,amount:10},reject)
    await admin.do('system.signup',{},reject)
    await buyer.do('billing.checkout',{planId:'spark'},{...reject,headers:{origin:'https://foreign.invalid'}})
    assert.equal((await read()).balance, enabled('billing') ? 30 : undefined)
  })
  await t.test('服务端价格、跨账户隔离、重复支付及全额退款', requires('billing'), async () => {
    const key = randomUUID()
    const order = await buyer.do('billing.checkout',{planId:'spark'},{key})
    assert(order.orderId)
    assert.deepEqual(await buyer.do('billing.checkout',{planId:'spark'},{key}),order)
    await buyer.do('billing.checkout',{planId:'studio-month'},{key,...reject})
    assert.equal((await read()).orders[0].amount,900)
    const args = {orderId:order.orderId}
    assert.deepEqual(await buyer.do('billing.order',args),order.order)
    await admin.do('billing.order',args,reject)
    await visitor.do('billing.order',args,reject)
    await admin.do('billing.pay',args,reject)
    const replay = randomUUID()
    await Promise.all(Array.from({length:4},()=>buyer.do('billing.pay',args,{key:replay})))
    assert.equal((await read()).balance,130)
    if (enabled('affiliate')) assert.equal((await admin.state()).data.affiliate.available,180)
    await buyer.do('billing.refund',args,reject)
    await admin.do('billing.refund',args)
    assert.equal((await read()).balance,30)
    assert.equal((await read()).orders[0].status,'refunded')
    if (enabled('affiliate')) assert.equal((await admin.state()).data.affiliate.available,0)
  })
  await t.test('生成预占、失败退还、成功作品可交付', requires('ai'), async () => {
    const start = () => buyer.do('ai.create',{kind:'image',prompt:'白鹭与松林',style:'alpine:3:4'})
    const first = await start()
    assert.equal((await read()).reserved,4)
    assert.equal((await read()).balance,26)
    assert.deepEqual(await buyer.do('ai.finish',{taskId:first.taskId,success:false}),
      {taskId:first.taskId,status:'failed',pending:false,error:'生成失败'})
    assert.equal((await read()).balance,30)
    const next = await start()
    assert.deepEqual(await buyer.do('ai.finish',{taskId:next.taskId,success:true}),
      {taskId:next.taskId,status:'succeeded',pending:false})
    const data = await read()
    assert.equal(data.balance,26)
    assert.equal(data.reserved,0)
    const file = data.tasks.find(x=>x.id===next.taskId).output
    assert.equal(file, `/api/tasks/${next.taskId}/media.svg`)
    const download = await buyer.request(file.slice(5), undefined, {media:true})
    assert.equal(download.status, 200)
    assert.match(download.headers.get('content-type'), /^image\/svg\+xml/)
    assert.match(await download.text(), /^<svg/)
    assert.equal((await admin.request(file.slice(5), undefined, {media:true})).status, 404)
    assert(!(await visitor.state()).data.tasks?.length)
  })
  await t.test('订阅开通与取消后保留本期权益', requires('billing'), async () => {
    const before = (await read()).balance
    const {orderId} = await buyer.do('billing.checkout',{planId:'studio-month'})
    await buyer.do('billing.pay',{orderId})
    assert.equal((await read()).subscription?.status,'active')
    await buyer.do('billing.cancel')
    assert.equal((await read()).subscription?.status,'canceled')
    assert.equal((await read()).balance,before+300)
  })
  await t.test('站点自有导出预设使用相同的账户、交易和幂等约束',requires('image-profiles'),async () => {
    const {profilePrice} = await import('../src/site/profiles.ts')
    const before=(await read()).balance
    const input={name:'Article banner',maxEdge:1200,quality:72,format:'webp'}
    const key=randomUUID(), payload={...input,expectedCost:profilePrice()}
    await visitor.do('imageProfile.save',payload,reject)
    const receipt=await buyer.do('imageProfile.save',payload,{key})
    assert.deepEqual(await buyer.do('imageProfile.save',payload,{key}),receipt)
    const id=receipt.id
    await admin.do('imageProfile.remove',{id},reject)
    assert.deepEqual(await admin.do('imageProfile.list'),{items:[]})
    assert.deepEqual(await buyer.do('imageProfile.list'),{items:[{...input,id}]})
    await buyer.do('imageProfile.remove',{id})
    assert.deepEqual(await buyer.do('imageProfile.list'),{items:[]})
    assert.equal((await read()).balance,before-profilePrice())
  })
  let ticketId
  await t.test('工单双向沟通', requires('support'), async () => {
    await buyer.do('ticket.open',{subject:'下载作品',body:'能保存原图吗？'})
    ticketId = (await read()).tickets[0].id
    await admin.do('ticket.reply',{id:ticketId,body:'可以在作品页下载。'})
    assert.equal((await read()).tickets[0].messages.length,2)
  })
  await t.test('内容发布', requires('content'), async () => {
    await admin.do('post.publish',{slug:'first-'+run,title:'作品集',body:'第一次印刷的故事'})
    assert(!('posts' in (await visitor.state()).data))
    const page=await visitor.request('posts?query='+encodeURIComponent('印刷'))
    assert.equal(page.total,1)
    assert.equal(page.items[0].slug,'first-'+run)
    assert(!('body' in page.items[0]))
    assert.deepEqual(await buyer.do('post.list'),page)
    const detail=await visitor.request('posts/first-'+run)
    assert.equal(detail.body,'第一次印刷的故事')
    assert.equal((await buyer.do('post.get',{slug:detail.slug})).body,detail.body)
  })
  await t.test('个人历史仅包含已启用的业务，校验记录归属',async () => {
    const workspace=await buyer.do('workspace.read')
    const state=await read()
    const compact={
      tasks:({userId,finishedAt,style,...item})=>item.kind==='image'||style!=='alpine:3:4'?{...item,style}:item,
      ledger:({userId,sourceId,...item})=>item,
      notifications:({id,read,title,createdAt})=>({id,read,title,createdAt}),
      timeline:({userId,context,...item})=>item,
    }
    for(const key of ['orders','tickets','ledger','tasks','notifications','timeline','submissions','withdrawals']){
      const feature = operationOwners.get('my.'+key)
      if (feature && !enabled(feature)) {
        assert(!Object.hasOwn(state,key),key)
        assert(!Object.hasOwn(workspace,key),key)
        await buyer.do('my.'+key,{},reject)
        continue
      }
      const history=await buyer.do('my.'+key)
      assert.deepEqual(history.items,workspace[key])
      assert.deepEqual(compact[key]?history.items.map(compact[key]):history.items,state[key])
      if(key==='timeline' && ticketId)assert(history.items.some(item=>item.context?.kind==='ticket.opened'&&item.context.resourceId===ticketId))
      await buyer.do('my.'+key,{userId:owner.id},reject)
      await visitor.do('my.'+key,{},reject)
    }
  })
  await t.test('MCP 权限、只读预览、人工审批、撤销', requires('agents', 'billing'), async () => {
    const {token} = await admin.do('agent.create',{name:'review',scopes:['workspace.read','credits.grant']})
    assert(token)
    const agent = member(token)
    const tools = await agent.request('mcp',{jsonrpc:'2.0',id:1,method:'tools/list',params:{}})
    assert.deepEqual(tools.result.tools.map(x=>x.name).sort(),['credits.grant','workspace.read'])
    const call = await agent.request('mcp',{jsonrpc:'2.0',id:2,method:'tools/call',params:{name:'workspace.read',arguments:{}}})
    assert(call.result && !call.result.isError)
    const previous = (await read()).balance
    const input = {userId:user.id,amount:14}
    await agent.do('credits.grant',input,{headers:{'x-preview':'true'}})
    assert.equal((await read()).balance,previous)
    assert.equal((await admin.do('approval.list')).total,0)
    await agent.do('credits.grant',input)
    const {items:agents}=await admin.do('agent.list',{query:'review'})
    const {items:approvals}=await admin.do('approval.list',{status:'pending'})
    assert.equal((await admin.state()).data.admin.overview.approvals,1)
    assert(!('digest' in agents[0]))
    assert.equal(approvals[0]?.status,'pending')
    assert.equal((await read()).balance,previous)
    await admin.do('approval.decide',{id:approvals[0].id,approve:true})
    assert.equal((await read()).balance,previous+14)
    await admin.do('agent.revoke',{id:agents[0].id})
    await agent.do('workspace.read',{},reject)
    assert(!JSON.stringify(await admin.state()).includes(token))
  })
  await t.test('退回投稿保留已付订单，公开列表不留草稿', requires('showcase'), async () => {
    const entry=await buyer.do('submission.create',{title:'本地练习',body:'独立验收用的作品',url:'https://example.org/'})
    await buyer.do('billing.pay',{orderId:entry.orderId})
    const page=await admin.do('submission.list',{status:'pending',query:'本地练习'})
    assert.equal(page.items[0].id,entry.id)
    assert.equal((await admin.state()).data.admin.overview.submissions,1)
    await admin.do('submission.review',{id:entry.id,revision:0,approve:false,reason:'补上项目简介'})
    const data=await read()
    assert.equal(data.orders.find(o=>o.id===entry.orderId).status,'paid')
    assert.equal(data.submissions.find(o=>o.id===entry.id).status,'correction')
    assert.equal((await visitor.state()).data.showcase.length,0)
    assert.deepEqual(await visitor.request('showcase'),{total:0,items:[]})
    const project={title:'公开练习',body:'已通过的作品',url:'https://example.org/approved'}
    const approved=await buyer.do('submission.create',project)
    await buyer.do('billing.pay',{orderId:approved.orderId})
    await admin.do('submission.review',{id:approved.id,revision:0,approve:true})
    const {total,items}=await visitor.request('showcase')
    assert.equal(total,1)
    assert.deepEqual(items,[{...project,id:approved.id,createdAt:items[0].createdAt}])
    assert.deepEqual(await visitor.request('showcase?query=本地练习'),{total:0,items:[]})
    assert.deepEqual((await visitor.state()).data.showcase,[])
    assert.deepEqual((await read()).showcase,[])
  })
  await t.test('限用一次的兑换码在两个账户之间只有一次生效', requires('redeem'), async () => {
    const previous=(await read()).balance+(await admin.state()).data.balance
    const {code}=await admin.do('redeem.create',{amount:15,days:1,limit:1})
    const redeem=async actor=>actor.do('credits.redeem',{code})
    const results=await Promise.allSettled([redeem(buyer),redeem(admin)])
    assert.equal(results.filter(v=>v.status==='fulfilled').length,1)
    assert.equal((await read()).balance+(await admin.state()).data.balance,previous+15)
    await buyer.do('credits.redeem',{code},reject)
  })
  await t.test('变价保护、历史订单快照以及审核后再执行', requires('billing', 'agents'), async () => {
    const plan={id:'print',name:'Print',price:200,credits:4,interval:'once',enabled:true}
    await buyer.do('billing.plan',plan,reject)
    await admin.do('billing.plan',plan)
    const {orderId}=await buyer.do('billing.checkout',{planId:plan.id,expectedPrice:200,expectedCredits:4})
    const previous=(await read()).balance
    await admin.do('billing.plan',{...plan,price:300,credits:6})
    await buyer.do('billing.checkout',{planId:plan.id,expectedPrice:200,expectedCredits:4},reject)
    await buyer.do('billing.pay',{orderId})
    const paid=await read()
    assert.equal(paid.orders.find(x=>x.id===orderId).amount,200)
    assert.equal(paid.balance,previous+4)
    const {token}=await admin.do('agent.create',{name:'member',scopes:['billing.gift','billing.orders']})
    const delegate=member(token)
    const page=await delegate.do('billing.orders',{userId:user.id,limit:1})
    assert.equal(page.items.length,1)
    assert(!('reference' in page.items[0])&&!('checkout' in page.items[0]))
    await delegate.do('admin.read',{},reject)
    const gift={userId:user.id,planId:'studio-month',memberDays:5}
    const proposal=await delegate.do('billing.gift',gift)
    assert.equal(proposal.status,'pending')
    const monthly=paid.plans.find(p=>p.id===gift.planId)
    await admin.do('billing.plan',{id:monthly.id,name:monthly.name,interval:monthly.interval,
      enabled:true,price:monthly.price,credits:monthly.credits+1})
    await admin.do('approval.decide',{id:proposal.approvalId,approve:true},reject)
    assert.equal((await read()).balance,paid.balance)
  })
  await t.test('批量会员兑换不会生成付款或佣金', requires('redeem'), async()=>{
    const before=await read()
    const {codes}=await admin.do('redeem.create',{limit:1,days:2,count:3,planId:'studio-month',memberDays:7})
    assert.equal(new Set(codes).size,3)
    await buyer.do('credits.redeem',{code:codes[0]})
    await buyer.do('credits.redeem',{code:codes[0]},reject)
    const after=await read()
    assert.equal(after.orders.length,before.orders.length)
    assert.equal(after.membership.status,'active')
    assert.equal(after.balance-before.balance,before.plans.find(p=>p.id==='studio-month').credits)
  })
  await t.test('临时客服仅能查看工单，撤销同时收回令牌权限', requires('support', 'agents'), async () => {
    const scopes=['ticket.list','ticket.respond']
    const team=await admin.do('role.save',{name:'客服',scopes})
    const args={id:team.id,revision:team.revision,userId:user.id,assigned:true}
    const update=await admin.do('role.assign',args)
    await admin.do('role.assign',args,reject)
    assert(!(await buyer.state()).admin)
    assert(!(await read()).admin)
    const {token}=await buyer.do('agent.create',{name:'answer',scopes})
    const agent=member(token)
    const {items}=await agent.do('ticket.list')
    assert.equal(items[0].subject,'下载作品')
    await agent.do('billing.orders',{},reject)
    const reply=await agent.do('ticket.respond',{id:items[0].id,body:'已记录。'})
    assert.equal(reply.status,'pending')
    await admin.do('role.revoke',{id:team.id,revision:update.revision})
    await agent.do('ticket.list',{},reject)
    await buyer.do('ticket.list',{},reject)
    await admin.do('approval.decide',{id:reply.approvalId,approve:true},reject)
    assert.equal((await read()).tickets[0].messages.length,2)
  })
  await t.test('个人会话与访问令牌按页读取，首轮稳定且仅本人可见', requires('ai', 'agents'), async()=>{
    const client=member()
    await client.signup('pages')
    const first=await client.do('ai.chat',{prompt:'第一轮'})
    await client.do('ai.finish',{taskId:first.taskId,success:true})
    const second=await client.do('ai.chat',{id:first.id,prompt:'第二轮'})
    await client.do('ai.finish',{taskId:second.taskId,success:true})
    const list=await client.do('my.conversations')
    assert.equal(list.total,1)
    assert.equal(list.items[0].turnCount,2)
    assert.equal(list.items[0].title,'第一轮')
    assert.deepEqual((await client.state()).data.conversations,list.items)
    const earlier=await client.do('my.conversation',{id:first.id,limit:1,offset:1})
    assert.equal(earlier.total,2)
    assert.equal(earlier.turns[0].id,first.taskId)
    await admin.do('my.conversation',{id:first.id},reject)
    const key=await client.do('agent.create',{name:'分页',scopes:['my.agents']})
    const keys=await client.do('my.agents',{status:'active'})
    assert.equal(keys.total,1)
    assert.equal(keys.items[0].id,key.id)
    assert(!('digest' in keys.items[0]))
    await client.do('agent.revoke',{id:key.id})
    await member(key.token).do('my.agents',{},reject)
    await client.do('ai.deleteChat',{id:first.id})
    assert.equal((await client.do('my.conversations')).total,0)
  })
  await t.test('不同幂等键并发支付、跨批预占和退款负余额追缴', requires('ai', 'affiliate'), async () => {
    await admin.do('billing.settings',{signupCredits:0,signupDays:30})
    const client=member()
    const {user:account}=await client.signup('wallet', (await admin.state()).data.referralCode)
    const state=async ()=>(await client.state()).data
    const order={orderId:(await client.do('billing.checkout',{planId:'spark'})).orderId}
    const before=(await admin.state()).data.affiliate.available
    const confirmations=await Promise.allSettled(Array.from({length:4},()=>client.do('billing.pay',order)))
    assert.equal(confirmations.filter(r=>r.status==='fulfilled').length,1)
    for(const r of confirmations) if(r.status==='rejected') assert.match(r.reason.message,/billing.pay 409 订单已结算/)
    assert.equal((await state()).balance,100)
    assert.equal((await state()).ledger.filter(e=>e.type==='grant').length,1)
    assert.equal((await admin.state()).data.affiliate.available,before+180)
    const withdrawal=await admin.do('affiliate.withdraw',{amount:before+180,account:'test'})
    const grant=amount=>admin.do('credits.grant',{userId:account.id,amount,days:1})
    await grant(2)
    const task=()=>client.do('ai.create',{kind:'image',prompt:'批次测试'})
    const first=await task()
    await client.do('ai.finish',{...first,success:true})
    const second=await task()
    assert.equal((await state()).reserved,4)
    assert.equal((await admin.do('affiliate.withdrawals',{status:'pending'})).items[0].id,withdrawal.id)
    await admin.do('billing.refund',order)
    const after=await state()
    assert.equal(after.reserved,0)
    assert.equal(after.balance,-2)
    assert.equal(after.tasks.find(t=>t.id===second.taskId).status,'failed')
    assert.equal((await admin.state()).data.withdrawals.find(w=>w.id===withdrawal.id).status,'rejected')
    await client.do('ai.finish',{...second,success:true},reject)
    await grant(6)
    assert.equal((await state()).balance,4)
    const attempts=await Promise.allSettled([task(),task(),task()])
    assert.equal(attempts.filter(r=>r.status==='fulfilled').length,1)
    assert.equal((await state()).balance,0)
    assert.equal((await state()).reserved,4)
    const page=await admin.do('ai.tasks',{userId:account.id,status:'pending',limit:1})
    assert.equal(page.total,1)
    assert(!('prompt' in page.items[0]))
    assert.equal((await admin.do('admin.users',{userId:account.id,status:'unverified'})).total,1)
    assert.equal((await admin.do('admin.users',{query:'%'})).total,0)
  })
})
