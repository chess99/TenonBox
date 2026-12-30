import { localD1 } from '../../../../tests/local-d1.ts'
import { createCipheriv, createHmac, generateKeyPairSync, sign, verify } from 'node:crypto'
import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { join } from 'node:path'
import { sql } from 'drizzle-orm'
import { enabled } from '../../../product.ts'
import { createApi } from '../../../platform/api.ts'
import { openD1, type RelationalDb } from '../../../platform/db/runtime.ts'
import { sqliteStore } from '../../../platform/local.ts'
import { origin, person, other } from '../../../platform/fixtures.ts'

for (const [provider,backend,scenario] of [
  ['creem','sqlite','丢包'], ['paypal','local-d1','丢包'], ['creem','sqlite','余额不足'], ['creem','sqlite','全退通知先到'],
]) test(backend+'：'+provider+' '+scenario+'，跨重启只发起一次退款',{ skip:!enabled('billing') },async t=>{
  const dir=mkdtempSync(join(tmpdir(),'tenon-merchant-refund-'))
  const proxy=backend==='local-d1'?await localD1():undefined
  const open=async()=>proxy?openD1(proxy.env.DB,'production'):sqliteStore(dir,'production', 'migrate')
  const close=async(db:RelationalDb)=>{if ('close' in db) await(db as Awaited<ReturnType<typeof sqliteStore>>).close()}
  let db=await open()
  t.after(async()=>{await close(db);await proxy?.dispose();rmSync(dir,{recursive:true,force:true})})
  const env={BETTER_AUTH_SECRET:crypto.randomUUID()+crypto.randomUUID(),APP_URL:origin,PAYMENT_TEST_MODE:'true',CREEM_API_KEY:'test-api-key',CREEM_WEBHOOK_SECRET:'test-hook',CREEM_PRODUCTS:'{"spark":"p"}',
    PAYPAL_CLIENT_ID:'merchant',PAYPAL_CLIENT_SECRET:'secret',PAYPAL_WEBHOOK_ID:'hook'}
  let api=createApi(db,env)
  const send=(p:string,data:object,cookie='')=>api(new Request(origin+'/api/'+p,{method:'POST',headers:{origin,cookie,'content-type':'application/json',
    'idempotency-key':crypto.randomUUID()},body:JSON.stringify(data)}))
  const register=async(data:typeof person)=>{
    const r=await send('auth/register',data);assert.equal(r.status,200);return r.headers.get('set-cookie')!.split(';')[0]
  }
  const operator=await register(person),buyer=await register(other)
  await db.atomic([{query:sql`UPDATE users SET verified=1,verified_at=created_at,role='admin' WHERE email=${person.email}`,expected:1},
    {query:sql`UPDATE users SET verified=1,verified_at=created_at WHERE email=${other.email}`,expected:1}])
  const orderId=(await(await send('actions/billing.checkout',{planId:'spark'},buyer)).json()).orderId
  let posts=0, gets=0, refunded=false, partial=false,wrong=false
  const traceId = crypto.randomUUID()
  const original = {id:'co',currency:'USD',amount:900,amount_due:990,amount_paid:990,status:'paid',transaction:'txn_test',
    fx_currency:'PLN',fx_amount:3600,fx_amount_due:3960,fx_amount_paid:3960}
  const transaction = {id:'txn_test',mode:'test',order:'co',currency:'PLN',amount:3600,amount_paid:3960}
  let failedCheck = false
  const amount={currency_code:'USD',value:'9.00'}
  t.mock.method(globalThis,'fetch',async(url:string,opts:RequestInit)=>{
    const u=new URL(url)
    assert.ok(['https://test-api.creem.io','https://api-m.sandbox.paypal.com'].includes(u.origin))
    if(u.pathname.endsWith('/refunds')||u.pathname.endsWith('/refund')){
      assert.equal(opts.method,'POST');posts++
      if(provider==='creem')assert.deepEqual(JSON.parse(String(opts.body)),{transaction_id:'txn_test'})
      else {assert.equal(JSON.parse(String(opts.body)).amount.value,'9.00');assert.ok(new Headers(opts.headers).get('PayPal-Request-Id'))}
      if (scenario === '丢包') throw Error('fixture dropped response')
      if (scenario === '全退通知先到') {
        const event = JSON.stringify({eventType:'refund.created',object:{status:'succeeded',order:original,
          transaction:{...transaction,status:'refunded',refunded_amount:3960}}})
        const signature = createHmac('sha256',env.CREEM_WEBHOOK_SECRET).update(event).digest('hex')
        const ack = await api(new Request(origin+'/api/payments/creem/webhook',{method:'POST',body:event,
          headers:{'content-type':'application/json','creem-signature':signature}}))
        assert.equal(ack.status,200)
      } else failedCheck = true
      return Response.json({trace_id:traceId,status:400,message:['Insufficient balance','private@example.invalid']},{status:400})
    }
    if(u.pathname.endsWith('/token'))return Response.json({access_token:'testtoken'})
    if(opts.method==='POST'){
      if(provider==='creem')return Response.json({id:'chk_test',checkout_url:'https://test.creem.io/checkout'})
      return Response.json({id:'pporder',links:[{rel:'payer-action',href:'https://paypal.com/checkout'}]})
    }
    gets++
    if(failedCheck) return new Response(null,{status:503})
    if(u.pathname==='/v1/checkouts')return Response.json({id:'chk_test',mode:'test',status:'completed',request_id:orderId,order:original})
    if(u.pathname==='/v1/transactions')return Response.json({...transaction,
      amount:wrong?1:3600,amount_paid:3960,refunded_amount:partial?990:refunded?3960:0,status:partial?'partialRefund':refunded?'refunded':'paid'})
    if(u.pathname.endsWith('/orders/pporder'))return Response.json({id:'pporder',status:'COMPLETED',intent:'CAPTURE',
      purchase_units:[{custom_id:orderId,amount,payee:{merchant_id:'merchant'},payments:{captures:[{id:'capture',status:'COMPLETED',amount}]}}]})
    assert.ok(u.pathname.endsWith('/captures/capture'))
    return Response.json({id:'capture',status:partial?'PARTIALLY_REFUNDED':refunded?'REFUNDED':'COMPLETED',amount:wrong?{...amount,value:'0.01'}:amount})
  })
  t.after(()=>t.mock.restoreAll())
  const receipt=(action:string,who=operator)=>send('payments/'+provider+'/refund',{action,orderId,...(action==='submit'&&{period:'keep'})},who)
  const wallet=async()=>(await(await send('actions/workspace.read',{},buyer)).json()).balance
  const base=await wallet()
  assert.equal((await send('payments/'+provider+'/session',{orderId},buyer)).status,200)
  assert.equal((await send('payments/status',{orderId},operator)).status,404)
  assert.equal((await(await send('payments/status',{orderId},buyer)).json()).status,'paid')
  assert.equal(await wallet(),base+100)
  const before=gets
  assert.equal((await receipt('submit',buyer)).status,403)
  assert.equal(gets,before)
  wrong=true;assert.equal((await receipt('submit')).status,409);wrong=false
  const e=await(await receipt('check')).json()
  assert.equal(e.state,'none');assert.equal(e.amount,provider==='creem'?990:900)
  if (scenario === '丢包') {
    const outcomes=await Promise.all([receipt('submit'),receipt('submit')]);assert.ok(outcomes.some(r=>r.ok))
  } else {
    const submitted = await (await receipt('submit')).json()
    assert.equal(submitted.state, scenario === '余额不足' ? 'failed' : 'succeeded')
    assert.equal(submitted.retryable, false)
  }
  assert.equal(posts,1)
  await close(db);db=await open();api=createApi(db,env)
  failedCheck = false
  const saved = await (await receipt('record')).json()
  if (scenario === '全退通知先到') {
    assert.equal(saved.state,'succeeded');assert.equal(saved.reply,undefined);assert.equal(await wallet(),base)
    return
  }
  assert.equal(saved.state,scenario === '余额不足' ? 'failed' : 'unknown')
  if (scenario === '余额不足') {
    assert.deepEqual(saved.reply,{reason:'insufficient_balance',httpStatus:400,traceId})
    assert.ok(db.kind === 'sqlite')
    const [stored] = await db.read(rows => rows(sql`SELECT checkout_json FROM orders WHERE id=${orderId}`))
    assert.doesNotMatch(String(stored.checkout_json),/private@example|Insufficient balance/)
    assert.equal((await receipt('record',buyer)).status,403)
    const buyerView = await (await send('actions/billing.order',{orderId},buyer)).text()
    assert.ok(!buyerView.includes(traceId) && !buyerView.includes('insufficient_balance'))
  }
  assert.deepEqual((await(await receipt('check')).json()).reply,saved.reply)
  assert.equal((await(await receipt('submit')).json()).state,saved.state);assert.equal(posts,1)
  partial=true
  const some = await (await receipt('submit')).json()
  assert.equal(some.state,'partial');assert.equal(some.reply,undefined);assert.equal(posts,1);assert.equal(await wallet(),base+100)
  partial=false;refunded=true
  const done=await(await receipt('check')).json();assert.equal(done.state,'succeeded');assert.equal(done.local,'refunded');assert.equal(done.effects.credits,100)
  assert.equal((await(await receipt('check')).json()).effects.credits,100)
  assert.equal(await wallet(),base);assert.equal(posts,1)
  const visible=JSON.stringify(await(await send('actions/billing.order',{orderId},buyer)).json())
  assert.ok(!visible.includes('merchant_id') && !visible.includes('txn_test') && !visible.includes('submittedAt') && !visible.includes('capture'))
})

test('Creem 真实 SQLite：按已付账期开单、重开后保留续费绑定并按指定期全退', {skip:!enabled('billing')},async t=>{
  const dir=mkdtempSync(join(tmpdir(),'tenon-creem-cycle-'))
  let db=await sqliteStore(dir,'production', 'migrate')
  t.after(async()=>{await db.close();rmSync(dir,{recursive:true,force:true})})
  const env={BETTER_AUTH_SECRET:crypto.randomUUID()+crypto.randomUUID(),APP_URL:origin,PAYMENT_TEST_MODE:'true',CREEM_API_KEY:'test',CREEM_WEBHOOK_SECRET:'testhook',CREEM_RECURRING_PRODUCTS:'{"studio-month":"p"}'}
  let api=createApi(db,env)
  const send=(route:string,body:object,headers:Record<string,string>={})=>api(new Request(origin+'/api/'+route,
    {method:'POST',headers:{origin,'content-type':'application/json','idempotency-key':crypto.randomUUID(),...headers},body:JSON.stringify(body)}))
  const register=async(data:typeof person)=>({cookie:(await send('auth/register',data)).headers.get('set-cookie')!.split(';')[0]})
  const a=await register(person),b=await register(other)
  await db.atomic([{query:sql`UPDATE users SET verified=1,verified_at=created_at,role='admin' WHERE email=${person.email}`,expected:1}])
  const firstOrder=await send('actions/billing.checkout',{planId:'studio-month'},b);const firstBody=await firstOrder.json();assert.equal(firstOrder.status,200,JSON.stringify(firstBody));const first=firstBody.orderId
  let meta:Record<string,string>={}, refunded=false,refunds=0
  const product={id:'p',mode:'test',billing_type:'recurring',billing_period:'every-month',status:'active',currency:'USD',price:1900}
  t.mock.method(globalThis,'fetch',async(url:string,o:RequestInit)=>{
    const u=new URL(url);assert.equal(u.origin,'https://test-api.creem.io')
    if(u.pathname==='/v1/products/p')return Response.json(product)
    if(u.pathname==='/v1/checkouts'&&o.method==='POST'){
      meta=JSON.parse(String(o.body)).metadata;return Response.json({id:'c1',checkout_url:'https://test.creem.io/start'})
    }
    if(u.pathname==='/v1/checkouts')return Response.json({id:'c1',mode:'test',status:'completed',request_id:first,product:'p',subscription:'sub_c',order:{id:'o1',transaction:'t1'}})
    if(u.pathname==='/v1/refunds'){
      assert.deepEqual(JSON.parse(String(o.body)),{transaction_id:'t2'});refunded=true;refunds++;return Response.json({status:'pending'})
    }
    assert.equal(u.pathname,'/v1/transactions');assert.equal(u.searchParams.get('transaction_id'),'t2')
    return Response.json({id:'t2',mode:'test',subscription:'sub_c',type:'invoice',currency:'USD',amount:1900,amount_paid:1900,
      refunded_amount:refunded?1900:0,status:refunded?'refunded':'paid'})
  })
  const request=await send('payments/creem/session',{orderId:first},b);assert.equal(request.status,200,await request.text())
  const now=Date.now(),begin=now-20*86400000,mid=now-86400000,until=now+29*86400000
  const event=async(tx:string,start:number,end:number)=>{
    const raw={eventType:'subscription.paid',object:{id:'sub_c',mode:'test',product,items:[{product_id:'p',units:1}],metadata:meta,
      last_transaction_id:tx,current_period_start_date:new Date(start).toISOString(),current_period_end_date:new Date(end).toISOString(),
      last_transaction:{id:tx,mode:'test',type:'invoice',subscription:'sub_c',status:'paid',currency:'USD',amount:1900,amount_paid:1900,period_start:start,period_end:end}}}
    return send('payments/creem/webhook',raw,{'creem-signature':createHmac('sha256','testhook').update(JSON.stringify(raw)).digest('hex')})
  }
  assert.equal((await event('t2',mid,until)).status,409)
  const firstR=await event('t1',begin,mid);assert.equal(firstR.status,200,await firstR.text())
  await db.close();db=await sqliteStore(dir,'production', 'migrate');api=createApi(db,env)
  const second=await event('t2',mid,until);assert.equal(second.status,200,await second.text())
  assert.equal((await event('t2',mid,until)).status,200)
  const workspace=async()=>(await(await send('actions/workspace.read',{},b)).json())
  const w=await workspace();assert.equal(w.orders.length,2);assert.equal(w.subscription.expiresAt,until)
  const renewal=w.orders.find((x:{id:string})=>x.id!==first);assert.equal(renewal.paymentProvider,'creem')
  const rr=await send('payments/creem/refund',{orderId:renewal.id,action:'submit',period:'withdraw'},a)
  const r=await rr.json();assert.equal(rr.status,200,JSON.stringify(r));assert.equal(r.state,'succeeded');assert.equal(refunds,1)
  assert.equal((await workspace()).subscription.expiresAt,mid)
  assert.equal((await workspace()).orders.find((x:{id:string})=>x.id===first).status,'paid')
})

for(const channel of ['alipay','wechat'] as const)test('人民币 '+channel+'：正式模式 SQLite 绑定收款、退款请求丢回执、重开库以同号复核',{skip:!enabled('billing')},async t=>{
  const gen=()=>generateKeyPairSync('rsa',{modulusLength:2048,publicKeyEncoding:{type:'spki',format:'pem'},privateKeyEncoding:{type:'pkcs8',format:'pem'}})
  const merchant=gen(),gateway=gen(), v3='01234567890123456789012345678901'
  const signed=(data:string)=>sign('sha256',Buffer.from(data),gateway.privateKey).toString('base64')
  const urlFormSignature=(form:URLSearchParams)=>{form.sort();return [...form].map(([k,v])=>k+'='+v).join('&')}
  const wxHeaders=(raw:string)=>{const stamp=String(Math.floor(Date.now()/1000));return {'wechatpay-serial':'PUB_KEY_ID_TST',
    'wechatpay-timestamp':stamp,'wechatpay-nonce':'fixture','wechatpay-signature':signed(stamp+'\nfixture\n'+raw+'\n')}}
  const env={BETTER_AUTH_SECRET:crypto.randomUUID()+crypto.randomUUID(),APP_URL:origin,CNY_PRICES:'{"spark":6001}',ALIPAY_APP_ID:'app',ALIPAY_SELLER_ID:'seller',ALIPAY_PRIVATE_KEY:merchant.privateKey,
    ALIPAY_PUBLIC_KEY:gateway.publicKey,WECHAT_APP_ID:'wxapp',WECHAT_MCH_ID:'3100',WECHAT_CERT_SERIAL:'ABCDEF',WECHAT_PRIVATE_KEY:merchant.privateKey,
    WECHAT_PUBLIC_KEY_ID:'PUB_KEY_ID_TST',WECHAT_PUBLIC_KEY:gateway.publicKey,WECHAT_API_V3_KEY:v3}
  const dir=mkdtempSync(join(tmpdir(),'tb-domestic-'+channel))
  let db=await sqliteStore(dir,'production', 'migrate'),api=createApi(db,env)
  t.after(async()=>{await db.close();rmSync(dir,{recursive:true,force:true})})
  const send=(route:string,obj:object,cookie='')=>api(new Request(origin+'/api/'+route,{method:'POST',headers:{origin,cookie,
    'content-type':'application/json','idempotency-key':crypto.randomUUID()},body:JSON.stringify(obj)}))
  const login=async(u:typeof person)=>{const r=await send('auth/register',u);assert.equal(r.status,200);return r.headers.get('set-cookie')!.split(';')[0]}
  const operator=await login(person),buyer=await login(other);await db.atomic([{query:sql`UPDATE users SET role='admin',verified=1,verified_at=created_at WHERE email=${person.email}`,expected:1}])
  const orderId=(await(await send('actions/billing.checkout',{planId:'spark'},buyer)).json()).orderId
  let returnState:'wait'|'paid'='wait',number='',grossOK=true,posts=0,phase:'absent'|'processing'|'partial'|'done'='absent',query=0
  const tx='630000008888',proof=()=> 'TB'+number
  t.mock.method(globalThis,'fetch',async(input:string,init:RequestInit)=>{
    const u=new URL(input)
    if(channel==='alipay'){
      assert.equal(u.href,'https://openapi.alipay.com/gateway.do')
      const form=new URLSearchParams(String(init.body)),sig=form.get('sign')!;form.delete('sign')
      assert.ok(verify('sha256',Buffer.from(urlFormSignature(form)),merchant.publicKey,Buffer.from(sig,'base64')))
      const name=form.get('method')!,biz=JSON.parse(form.get('biz_content')!)
      assert.equal(form.get('app_id'),'app');assert.equal(biz.out_trade_no,number);if(biz.trade_no!==undefined)assert.equal(biz.trade_no,tx)
      let body:object
      if(name==='alipay.trade.refund'){
        assert.equal(biz.out_request_no,proof());assert.equal(biz.refund_amount,'60.01');posts++;throw Error('lost reply')
      }else if(name==='alipay.trade.query'){
        body={code:'10000',out_trade_no:number,trade_no:tx,trade_status:biz.trade_no||returnState==='paid'?'TRADE_SUCCESS':'WAIT_BUYER_PAY',total_amount:grossOK?'60.01':'60.00',buyer_pay_amount:'60.01',trans_currency:'CNY'}
      }else{
        query++;assert.equal(name,'alipay.trade.fastpay.refund.query');assert.equal(biz.out_request_no,proof())
        body=phase==='absent'?{code:'40004',sub_code:'ACQ.TRADE_NOT_EXIST'}:{code:'10000',trade_no:tx,out_trade_no:number,out_request_no:proof(),total_amount:'60.01',
          refund_amount:phase==='partial'?'0.01':'60.01',...(phase!=='processing'&&{refund_status:'REFUND_SUCCESS'})}
      }
      const raw=JSON.stringify({...body,msg:'含空格的网关响应'},null,1)
      return new Response('{"'+name.replaceAll('.','_')+'_response":'+raw+',"sign":"'+signed(raw)+'"}')
    }
    assert.equal(u.origin,'https://api.mch.weixin.qq.com')
    const hdr=new Headers(init.headers).get('authorization')!,fields=Object.fromEntries([...hdr.matchAll(/(\w+)="([^"]+)"/g)].map(a=>[a[1],a[2]]))
    const auth=[init.method,u.pathname+u.search,fields.timestamp,fields.nonce_str,init.body??'',''].join('\n')
    assert.ok(verify('sha256',Buffer.from(auth),merchant.publicKey,Buffer.from(fields.signature,'base64')))
    let body:object,status=200
    if(u.pathname==='/v3/pay/transactions/native'){
      number=JSON.parse(String(init.body)).out_trade_no;body={code_url:'weixin://wxpay/bizpayurl?pr=test'}
    }else if(u.pathname==='/v3/pay/transactions/out-trade-no/'+number){
      body={appid:'wxapp',mchid:'3100',out_trade_no:number,transaction_id:tx,trade_state:returnState==='paid'?'SUCCESS':'NOTPAY',trade_type:'NATIVE',amount:{total:6001,currency:'CNY',payer_total:6001}}
    }else if(u.pathname==='/v3/pay/transactions/id/'+tx){
      assert.equal(u.searchParams.get('mchid'),'3100')
      body={appid:'wxapp',mchid:'3100',out_trade_no:number,transaction_id:tx,trade_state:phase==='done'?'REFUND':'SUCCESS',trade_type:'NATIVE',amount:{currency:'CNY',total:grossOK?6001:6000,payer_total:6001}}
    }else if(u.pathname==='/v3/refund/domestic/refunds'){
      assert.deepEqual(JSON.parse(String(init.body)),{transaction_id:tx,out_refund_no:proof(),amount:{total:6001,refund:6001,currency:'CNY'}})
      posts++;throw Error('lost reply')
    }else{
      query++;assert.equal(u.pathname,'/v3/refund/domestic/refunds/'+proof())
      if(phase==='absent'){body={code:'RESOURCE_NOT_EXISTS'};status=404}
      else body={out_refund_no:proof(),refund_id:'wx001',transaction_id:tx,out_trade_no:number,status:phase==='processing'?'PROCESSING':'SUCCESS',
        amount:{refund:phase==='partial'?1:6001,total:6001,payer_total:6001,payer_refund:phase==='partial'?1:6001,currency:'CNY'}}
    }
    const raw=JSON.stringify(body);return new Response(raw,{status,headers:wxHeaders(raw)})
  })
  const gate=await send('payments/'+channel+'/session',{orderId,mode:'pc',expectedAmount:6001},buyer)
  const hosted=await gate.json();assert.equal(gate.status,200,JSON.stringify(hosted))
  let webhook:Request
  if(channel==='alipay'){
    number=JSON.parse(new URL(hosted.url).searchParams.get('biz_content')!).out_trade_no
    const data=new URLSearchParams({out_trade_no:number,trade_no:tx,charset:'utf-8',total_amount:'60.01',trade_status:'TRADE_SUCCESS',app_id:'app',seller_id:'seller',notify_type:'trade_status_sync'})
    data.set('sign',signed(urlFormSignature(data)));data.set('sign_type','RSA2')
    webhook=new Request(origin+'/api/payments/alipay/webhook',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:data})
  }else{
    const payload={mchid:'3100',appid:'wxapp',transaction_id:tx,out_trade_no:number,trade_type:'NATIVE',trade_state:'SUCCESS',amount:{total:6001,currency:'CNY'}}
    const nonce='abcdefghijkl',ad='test',aes=createCipheriv('aes-256-gcm',Buffer.from(v3),Buffer.from(nonce));aes.setAAD(Buffer.from(ad))
    const ciphertext=Buffer.concat([aes.update(JSON.stringify(payload)),aes.final(),aes.getAuthTag()]).toString('base64')
    const raw=JSON.stringify({event_type:'TRANSACTION.SUCCESS',resource_type:'encrypt-resource',resource:{original_type:'transaction',algorithm:'AEAD_AES_256_GCM',nonce,associated_data:ad,ciphertext}})
    webhook=new Request(origin+'/api/payments/wechat/webhook',{method:'POST',headers:{'content-type':'application/json',...wxHeaders(raw)},body:raw})
  }
  const checkReturn=async(who:string)=>{const r=await send('payments/status',{orderId},who);return [r.status,(await r.json()).status]}
  assert.deepEqual(await checkReturn(operator),[404,undefined]);assert.deepEqual(await checkReturn(buyer),[200,'unconfirmed'])
  returnState='paid';assert.deepEqual(await checkReturn(buyer),[200,channel==='alipay'?'paid-awaiting-notice':'paid'])
  const ack=await api(webhook);assert.ok(ack.ok,await ack.text());assert.deepEqual(await checkReturn(buyer),[200,'paid'])
  const refund=async(action:string,who=operator)=>send('payments/'+channel+'/refund',{action,orderId,...(action==='submit'&&{period:'keep'})},who)
  const rec=async(action:string)=>{const r=await refund(action);const j=await r.json();assert.equal(r.status,200,JSON.stringify(j));return j}
  assert.equal((await refund('submit',buyer)).status,403);assert.equal(query,0)
  grossOK=false;assert.equal((await refund('submit')).status,409);assert.equal(posts,0);grossOK=true
  const checked=await rec('check');assert.equal(checked.currency,'CNY');assert.equal(checked.amount,6001);assert.equal(checked.state,'none')
  await Promise.all([refund('submit'),refund('submit')]);assert.equal(posts,1)
  await db.close();db=await sqliteStore(dir,'production', 'migrate');api=createApi(db,env)
  assert.equal((await rec('record')).state,'unknown')
  assert.equal((await rec('submit')).state,'unknown');phase='processing'
  assert.equal((await rec('submit')).state,channel==='wechat'?'pending':'review')
  phase='partial';assert.equal((await rec('submit')).state,'partial');phase='done'
  const final=await rec('check');assert.equal(final.state,'succeeded');assert.equal(final.local,'refunded');assert.equal(final.effects.credits,100);assert.equal(posts,1)
  assert.equal((await rec('submit')).effects.credits,100);assert.equal(posts,1)
})

test('Creem 单次订单处理状态跨请求保留，全退先到时不发放积分或佣金', {skip:!enabled('billing')}, async t=>{
  const db=await sqliteStore(':memory:','production', 'migrate')
  t.after(()=>db.close())
  const env={BETTER_AUTH_SECRET:crypto.randomUUID(),APP_URL:origin,PAYMENT_TEST_MODE:'true',CREEM_API_KEY:'only-fixture',
    CREEM_WEBHOOK_SECRET:'only-fixture-hook',CREEM_PRODUCTS:'{"spark":"prod_once"}'}
  const api=createApi(db,env)
  const post=(path:string,body:object,headers:Record<string,string>={})=>api(new Request(origin+'/api/'+path,{
    method:'POST',headers:{origin,'content-type':'application/json','idempotency-key':crypto.randomUUID(),...headers},body:JSON.stringify(body),
  }))
  const signup=await post('auth/register',person)
  const auth={cookie:signup.headers.get('set-cookie')!.split(';')[0]}
  const buy=async()=>(await (await post('actions/billing.checkout',{planId:'spark'},auth)).json()).orderId
  const orderId=await buy()
  const checkout={id:'ch_fixture',mode:'test',product:'prod_once',request_id:orderId,units:1,status:'completed'}
  const order={id:'order_1',mode:'test',type:'onetime',product:'prod_once',currency:'USD',status:'paid',amount:900,
    amount_due:990,amount_paid:990,transaction:'tx_bound'}
  const transaction={id:'tx_bound',mode:'test',order:'order_1',currency:'USD',amount:900,amount_paid:990,
    status:'refunded',refunded_amount:990}
  let created=0
  t.mock.method(globalThis,'fetch',async (url:string,opts:RequestInit)=>{
    if(opts.method==='POST'){
      created++
      return Response.json({...checkout,status:'pending',checkout_url:'https://test.creem.io/checkout'})
    }
    assert.ok(url.endsWith('/checkouts?checkout_id=ch_fixture'))
    return Response.json({...checkout,status:'processing'})
  })
  const notice=(eventType:string,object:object)=>{
    const body={eventType,object}
    return post('payments/creem/webhook',body,{'creem-signature':createHmac('sha256',env.CREEM_WEBHOOK_SECRET).update(JSON.stringify(body)).digest('hex')})
  }
  const read=async()=>(await (await post('actions/billing.order',{orderId},auth)).json())
  const balance=async()=>(await (await post('actions/workspace.read',{},auth)).json()).balance
  const before=await balance()
  assert.equal((await post('payments/creem/session',{orderId},auth)).status,200)
  assert.equal((await (await post('payments/status',{orderId},auth)).json()).status,'processing')
  assert.equal((await read()).paymentProcessing,true)
  assert.equal(await buy(),orderId)
  assert.equal((await post('payments/creem/session',{orderId},auth)).status,409)
  assert.equal(created,1)
  const full={status:'succeeded',checkout,order,transaction}
  const wrong=await notice('refund.created',{...full,checkout:{...checkout,id:'another'}})
  assert.equal(wrong.status,409)
  assert.equal((await read()).status,'pending')
  for(const type of ['refund.created','refund.created','checkout.completed','checkout.completed']){
    const result=await notice(type,type==='refund.created'?full:{...checkout,order})
    assert.equal(result.status,200,await result.text())
  }
  assert.equal((await read()).status,'refunded')
  assert.equal(await balance(),before)
  const [row]=await db.unit(tx=>tx.rows(sql`SELECT commission_json, (SELECT count(*) FROM credit_batches WHERE order_id=${orderId}) AS batches FROM orders WHERE id=${orderId}`))
  assert.equal(row.commission_json,null)
  assert.equal(row.batches,0)
})

test('买断商品共用后台目录、权限、赠送和兑换记录，支持退款后回退到限时权益', {skip:!enabled('billing')}, async t=>{
  // 真实加载独立产品目录。测试期间不改变其他用例已经导入的配置。
  const { product } = await import('../../../product.ts')
  const planId='pro-lifetime'
  await mkdir('.data', {recursive:true})
  const root = await mkdtemp(join('.data','lifetime-'))
  t.after(() => rm(root, {recursive:true, force:true}))
  await cp('package.json', join(root, 'package.json'))
  await cp('src', join(root, 'src'), { recursive:true, filter: path => !path.endsWith('.test.ts') })
  await writeFile(join(root, 'src/product.json'), JSON.stringify({
    ...product, features:['billing','redeem','agents'], lifetime:{id:planId,name:'PRO',price:1500,cnyPrice:6900}, paymentChannels:['creem'], selfServiceDeletion:true,
  }))
  const { fixture, fixtureDb }: typeof import('../../../platform/fixtures.ts') = await import(pathToFileURL(join(root, 'src/platform/fixtures.ts')).href)
  const {db,execute,register}=await fixture({TENON_SANDBOX:'true',CNY_PRICES:JSON.stringify({[planId]:9900}),STRIPE_SECRET_KEY:'abc',STRIPE_WEBHOOK_SECRET:'def'})
  t.after(()=>db.close())
  const owner=await register(),buyer=await register(other)
  const userId=buyer.user.id
  const { permissions } = await (await execute('state',undefined,owner.headers)).json()
  assert.ok(permissions.includes('billing.orders'))
  for (const name of ['billing.creditLedger','billing.subscriptions']) {
    assert.ok(!permissions.includes(name))
    assert.equal((await execute('actions/role.save',{name,scopes:[name]},owner.headers)).status,400)
  }
  const services = await (await execute('admin/services',undefined,owner.headers)).json()
  assert.ok(services.some((service:{id:string}) => service.id === 'creem'))
  assert.ok(!services.some((service:{id:string}) => service.id === 'stripe'))
  const see=async()=>(await execute('access',undefined,buyer.headers)).json()
  const call=async(name:string,input:object,h:Record<string,string>=buyer.headers)=>{
    const response=await execute('actions/'+name,input,h)
    assert.equal(response.status,200,name+' '+await response.clone().text())
    return response.json()
  }
  const fresh = fixtureDb(db,{TENON_SANDBOX:'true'})
  const anonymous = await fresh.execute('access')
  assert.equal(anonymous.headers.get('cache-control'),'private, no-store')
  const offer = await anonymous.json()
  assert.equal(offer.entitlement,'free')
  assert.equal(offer.user,null)
  assert.equal(offer.plan.cnyPrice,6900)
  assert.equal(offer.selfServiceDeletion,true)
  assert.deepEqual(offer.checkouts,['sandbox'])
  assert.equal((await fresh.execute('access',undefined,{authorization:'Bearer invalid'})).status,403)
  assert.equal((await see()).operator,false)
  assert.deepEqual(Object.keys((await see()).user).sort(),['email','id','name'])
  assert.equal((await see()).plan.price,1500)
  const paused=fixtureDb(db,{TENON_SANDBOX:'true',TENON_SALES_PAUSED:'true'})
  const duringPause=async()=>(await paused.execute('access',undefined,buyer.headers)).json()
  const stopped=await duringPause()
  assert.equal(stopped.salesPaused,true)
  assert.deepEqual(stopped.checkouts,[])
  assert.equal((await paused.execute('actions/billing.checkout',{planId},buyer.headers)).status,409)
  assert.deepEqual((await(await execute('state')).json()).providers.payments,[])
  const updated={id:planId,interval:'once',name:'PRO',price:1700,enabled:true,credits:0}
  assert.equal((await execute('actions/billing.plan',updated,buyer.headers)).status,403)
  await call('billing.plan',updated,owner.headers)
  assert.equal((await see()).plan.price,1700)
  assert.equal((await see()).plan.cnyPrice,9900)
  await call('billing.plan',{...updated,cnyPrice:0},owner.headers)
  assert.equal((await see()).plan.cnyPrice,9900)
  const [stored] = await db.read(rows => rows(sql`SELECT cny_price FROM plans WHERE id=${planId}`))
  assert.equal(stored.cny_price,null)
  assert.equal((await execute('actions/billing.checkout',{planId,expectedPrice:1500},buyer.headers)).status,409)
  const buy=()=>call('billing.checkout',{planId,expectedCredits:0,expectedPrice:1700})
  const [{orderId},second]=await Promise.all([buy(),buy()])
  assert.equal(second.orderId,orderId)
  assert.equal((await execute('auth/delete',{email:other.email},buyer.headers)).status,409)
  assert.equal((await execute('payments/cancel',{orderId},owner.headers)).status,404)
  assert.equal((await execute('payments/cancel',{orderId},buyer.headers)).status,200)
  const order=await buy()
  assert.notEqual(order.orderId,orderId)
  const permanent = {userId,planId,lifetime:true}
  const sendGift = (input:object, h:Record<string,string> = owner.headers) => execute('actions/billing.gift',input,h)
  assert.equal((await sendGift(permanent)).status,409)
  await call('billing.pay',{orderId:order.orderId})
  assert.equal((await sendGift(permanent)).status,409)
  assert.equal((await see()).order.status,'paid')
  assert.equal((await see()).entitlement,'lifetime')
  assert.equal((await (await execute('access',undefined,owner.headers)).json()).entitlement,'free')
  assert.equal((await see()).order.reference,undefined)
  assert.equal((await see()).order.checkout,undefined)
  assert.equal((await duringPause()).order.status,'paid')
  assert.equal((await execute('actions/billing.checkout',{planId},buyer.headers)).status,409)
  await call('billing.gift',{userId,planId,memberDays:2},owner.headers)
  await call('billing.refund',{orderId:order.orderId},owner.headers)
  assert.equal((await see()).order.status,'refunded')
  assert.equal((await see()).entitlement,'member')
  const gift=(await see()).membership
  assert.equal(gift.source,'gift')
  const {code}=await call('redeem.create',{planId,memberDays:5,limit:1,days:2,expectedCredits:0},owner.headers)
  await call('credits.redeem',{code})
  assert.equal((await see()).membership.expiresAt,gift.expiresAt+5*86400000)
  await call('redeem.revoke',{code,userId},owner.headers)
  assert.equal((await see()).membership.expiresAt,gift.expiresAt)

  assert.equal((await sendGift(permanent, buyer.headers)).status,403)
  assert.equal((await sendGift({userId,planId})).status,400)
  assert.equal((await sendGift({...permanent,memberDays:30})).status,400)
  const {token}=await call('agent.create',{name:'Gifts',scopes:['billing.gift']},owner.headers)
  const agent={authorization:'Bearer '+token}
  const {approvalId}=await call('billing.gift',permanent,agent)
  assert.ok(approvalId)
  assert.equal((await see()).entitlement,'member')
  await call('billing.plan',{...updated,enabled:false},owner.headers)
  assert.equal((await execute('actions/approval.decide',{id:approvalId,approve:true},owner.headers)).status,409)
  await call('billing.plan',updated,owner.headers)
  const headers={...owner.headers,'idempotency-key':crypto.randomUUID()}
  const result=await call('billing.gift',permanent,headers)
  assert.equal(result.expiresAt,null)
  assert.deepEqual(await call('billing.gift',permanent,headers),result)
  assert.equal((await sendGift(permanent)).status,409)
  assert.equal((await execute('actions/billing.checkout',{planId},buyer.headers)).status,409)
  const unused=await call('redeem.create',{planId,memberDays:2,limit:1,days:2},owner.headers)
  assert.equal((await execute('actions/credits.redeem',{code:unused.code},buyer.headers)).status,409)
  const [row]=await db.read(rows=>rows(sql`SELECT used_count FROM redeem_codes WHERE code=${unused.code}`))
  assert.equal(row.used_count,0)
  await call('billing.plan',{...updated,enabled:false},owner.headers)
  const active=await duringPause()
  assert.equal(active.entitlement,'lifetime')
  assert.equal(active.order.status,'refunded')
  assert.deepEqual(active.membership,{planId,name:'PRO',source:'gift',status:'active',expiresAt:null})
  assert.equal((await call('admin.accounts',{userId},owner.headers)).items[0].accessLevel,'lifetime')
  const rights=await call('my.rights',{})
  assert.equal(rights.items.find((r:{id:string})=>r.id===result.id).endsAt,undefined)
  const timeline=await call('my.timeline',{}, {...buyer.headers,'x-tenon-language':'en'})
  assert.ok(timeline.items.some((item:{body:string})=>item.body==='You received lifetime access to PRO.'))
})
