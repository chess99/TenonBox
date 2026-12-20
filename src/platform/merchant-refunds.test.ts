import { createHmac } from 'node:crypto'
import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { sql } from 'drizzle-orm'
import type { D1Database } from '@cloudflare/workers-types'
import { enabled } from '../product.ts'
import { createApi } from './api.ts'
import { openD1, type RelationalDb } from './db/runtime.ts'
import { sqliteStore } from './local.ts'
import { origin, person, other } from './fixtures.ts'

for (const [provider,backend] of [['creem','sqlite'],['paypal','local-d1']]) test(backend+'：'+provider+' 支付回跳与全额退款跨重启只发起一次',{ skip:!enabled('billing') },async t=>{
  const dir=mkdtempSync(join(tmpdir(),'tenon-merchant-refund-'))
  const proxy=backend==='local-d1'?await(await import('wrangler')).getPlatformProxy<{DB:D1Database}>({persist:false,remoteBindings:false,envFiles:[]}):undefined
  const open=async()=>proxy?openD1(proxy.env.DB,'production'):sqliteStore(dir,'production')
  const close=async(db:RelationalDb)=>{if ('close' in db) await(db as Awaited<ReturnType<typeof sqliteStore>>).close()}
  let db=await open()
  t.after(async()=>{await close(db);await proxy?.dispose();rmSync(dir,{recursive:true,force:true})})
  const env={APP_URL:origin,PAYMENT_TEST_MODE:'true',CREEM_API_KEY:'test-api-key',CREEM_WEBHOOK_SECRET:'test-hook',CREEM_PRODUCTS:'{"spark":"p"}',
    PAYPAL_CLIENT_ID:'merchant',PAYPAL_CLIENT_SECRET:'secret',PAYPAL_WEBHOOK_ID:'hook'}
  let api=createApi(db,env)
  const send=(p:string,data:object,cookie='')=>api(new Request(origin+'/api/'+p,{method:'POST',headers:{origin,cookie,'content-type':'application/json',
    'idempotency-key':crypto.randomUUID()},body:JSON.stringify(data)}))
  const register=async(data:typeof person)=>{
    const r=await send('auth/register',data);assert.equal(r.status,200);return r.headers.get('set-cookie')!.split(';')[0]
  }
  const operator=await register(person),buyer=await register(other)
  await db.atomic([{query:sql`UPDATE users SET verified=1,role='admin' WHERE email=${person.email}`,expected:1},
    {query:sql`UPDATE users SET verified=1 WHERE email=${other.email}`,expected:1}])
  const orderId=(await(await send('actions/billing.checkout',{planId:'spark'},buyer)).json()).orderId
  let posts=0, gets=0, refunded=false, partial=false,wrong=false
  const amount={currency_code:'USD',value:'9.00'}
  t.mock.method(globalThis,'fetch',async(url:string,opts:RequestInit)=>{
    const u=new URL(url)
    assert.ok(['https://test-api.creem.io','https://api-m.sandbox.paypal.com'].includes(u.origin))
    if(u.pathname.endsWith('/refunds')||u.pathname.endsWith('/refund')){
      assert.equal(opts.method,'POST');posts++
      if(provider==='creem')assert.deepEqual(JSON.parse(String(opts.body)),{transaction_id:'txn_test'})
      else {assert.equal(JSON.parse(String(opts.body)).amount.value,'9.00');assert.ok(new Headers(opts.headers).get('PayPal-Request-Id'))}
      throw Error('fixture dropped response')
    }
    if(u.pathname.endsWith('/token'))return Response.json({access_token:'testtoken'})
    if(opts.method==='POST'){
      if(provider==='creem')return Response.json({id:'chk_test',checkout_url:'https://test.creem.io/checkout'})
      return Response.json({id:'pporder',links:[{rel:'payer-action',href:'https://paypal.com/checkout'}]})
    }
    gets++
    if(u.pathname==='/v1/checkouts')return Response.json({id:'chk_test',mode:'test',status:'completed',request_id:orderId,order:{
      id:'co',currency:'USD',amount:900,amount_due:990,amount_paid:990,status:'paid',transaction:'txn_test'}})
    if(u.pathname==='/v1/transactions')return Response.json({id:'txn_test',mode:'test',order:'co',currency:'USD',
      amount:wrong?1:900,amount_paid:990,refunded_amount:partial?120:refunded?990:0,status:partial?'partialRefund':refunded?'refunded':'paid'})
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
  const outcomes=await Promise.all([receipt('submit'),receipt('submit')]);assert.ok(outcomes.some(r=>r.ok));assert.equal(posts,1)
  await close(db);db=await open();api=createApi(db,env)
  assert.equal((await(await receipt('record')).json()).state,'unknown')
  assert.equal((await(await receipt('submit')).json()).state,'unknown');assert.equal(posts,1)
  partial=true;assert.equal((await(await receipt('submit')).json()).state,'partial');assert.equal(posts,1);assert.equal(await wallet(),base+100)
  partial=false;refunded=true
  const done=await(await receipt('check')).json();assert.equal(done.state,'succeeded');assert.equal(done.local,'refunded');assert.equal(done.effects.credits,100)
  assert.equal((await(await receipt('check')).json()).effects.credits,100)
  assert.equal(await wallet(),base);assert.equal(posts,1)
  const visible=JSON.stringify(await(await send('actions/billing.order',{orderId},buyer)).json())
  assert.ok(!visible.includes('merchant_id') && !visible.includes('txn_test') && !visible.includes('submittedAt') && !visible.includes('capture'))
})

test('Creem 真实 SQLite：按已付账期开单、重开后保留续费绑定并按指定期全退', {skip:!enabled('billing')},async t=>{
  const dir=mkdtempSync(join(tmpdir(),'tenon-creem-cycle-'))
  let db=await sqliteStore(dir,'production')
  t.after(async()=>{await db.close();rmSync(dir,{recursive:true,force:true})})
  const env={APP_URL:origin,PAYMENT_TEST_MODE:'true',CREEM_API_KEY:'test',CREEM_WEBHOOK_SECRET:'testhook',CREEM_RECURRING_PRODUCTS:'{"studio-month":"p"}'}
  let api=createApi(db,env)
  const send=(route:string,body:object,headers:Record<string,string>={})=>api(new Request(origin+'/api/'+route,
    {method:'POST',headers:{origin,'content-type':'application/json','idempotency-key':crypto.randomUUID(),...headers},body:JSON.stringify(body)}))
  const register=async(data:typeof person)=>({cookie:(await send('auth/register',data)).headers.get('set-cookie')!.split(';')[0]})
  const a=await register(person),b=await register(other)
  await db.atomic([{query:sql`UPDATE users SET verified=1,role='admin' WHERE email=${person.email}`,expected:1}])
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
  await db.close();db=await sqliteStore(dir,'production');api=createApi(db,env)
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
