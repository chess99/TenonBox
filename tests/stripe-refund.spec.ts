import { test, expect } from '@playwright/test'
import { randomUUID, createHmac } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { enabled } from '../src/product'
import { createApi } from '../src/platform/api'
import { sqliteStore } from '../src/platform/local'
import { refundReads } from '../src/modules/billing/providers/fixtures'
import {openFixture, fit } from './e2e'

test.skip(!enabled('billing'), 'requires billing')
for (const name of ['Stripe', 'Creem']) for (const mobile of [false, true]) test(name + ' full refund via operator UI: ' + (mobile ? 'mobile Chinese dark' : 'desktop English light'), async ({ page,baseURL }) => {
  // 真正的浏览器按钮 → 已登录的生产模式 createApi → 临时 SQLite。只有商户网络边界返回合成数据。
  const origin = 'https://refund.invalid'
  const provider = name.toLowerCase(), traceId = randomUUID()
  const env = { BETTER_AUTH_SECRET:randomUUID()+randomUUID(), APP_URL: origin, STRIPE_SECRET_KEY:'fixture-only', STRIPE_WEBHOOK_SECRET:'local-hook', PAYMENT_TEST_MODE:'true',
    CREEM_API_KEY:'fixture-only',CREEM_WEBHOOK_SECRET:'local-hook',CREEM_PRODUCTS:'{"spark":"p"}' }
  const db = await sqliteStore(':memory:', 'production', 'migrate')
  const api = createApi(db,env)
  const post = (path:string,data:object,headers:Record<string,string>={}) => api(new Request(origin+'/api/'+path,
    { method:'POST', headers:{origin,'content-type':'application/json','idempotency-key':randomUUID(),...headers},body:JSON.stringify(data) }))
  let submitted=0, settled=false, orderId=''
  const original=globalThis.fetch
  globalThis.fetch = async (input, init) => {
    const url=String(input)
    if (name === 'Creem' && new URL(url).origin === 'https://test-api.creem.io') {
      if (init?.method === 'POST' && url.endsWith('/checkouts'))
        return Response.json({id:'chk_test',checkout_url:'https://test.creem.io/fixture'})
      if (init?.method === 'POST' && url.endsWith('/refunds')) {
        submitted++
        return Response.json({trace_id:traceId,status:400,message:['Insufficient available balance','private@example.invalid']},{status:400})
      }
      if (url.includes('/checkouts?')) return Response.json({id:'chk_test',mode:'test',status:'completed',request_id:orderId,order:{
        id:'co',currency:'USD',amount:900,amount_due:900,amount_paid:900,status:'paid',transaction:'tx_test'}})
      if (url.includes('/transactions?')) return Response.json({id:'tx_test',mode:'test',order:'co',currency:'USD',
        amount:900,amount_paid:900,refunded_amount:settled?900:0,status:settled?'refunded':'paid'})
      throw Error('Unknown Creem fixture path')
    }
    if (new URL(url).origin !== 'https://api.stripe.com') throw Error('Unexpected non-fixture request')
    if (init?.method === 'POST' && url.endsWith('/checkout/sessions'))
      return Response.json({ id:'cs_1',url:'https://checkout.stripe.com/fixture' })
    if (init?.method === 'POST' && url.endsWith('/refunds')) {
      submitted++; if (mobile) throw new Error('Synthetic lost response')
      return Response.json({ id:'re_1', status:'pending' })
    }
    const reply=refundReads(url,orderId,900)
    if (!reply) throw Error('Unknown fixture path')
    if ('latest_charge' in reply && reply.latest_charge && !settled) Object.assign(reply.latest_charge,
      { refunded: submitted > 0 && !mobile, amount_refunded:submitted && !mobile ? 900 : 0 })
    if ('data' in reply && reply.data && !settled) {
      if (submitted && !mobile) reply.data[0].status='pending'; else reply.data=[]
    }
    return Response.json(reply)
  }
  try {
    const reg = async (email:string) => {
      const r=await post('auth/register',{ email,name:'Tester',password:randomUUID() })
      expect(r.status).toBe(200)
      return r.headers.get('set-cookie')!.split(';')[0]
    }
    const cookie=await reg('admin@example.invalid'), buyer=await reg('buyer@example.invalid')
    await db.atomic([{query:sql`UPDATE users SET verified=1,verified_at=created_at,role='admin' WHERE email='admin@example.invalid'`,expected:1},
      {query:sql`UPDATE users SET verified=1,verified_at=created_at WHERE email='buyer@example.invalid'`,expected:1}])
    const res=await post('actions/billing.checkout',{planId:'spark'},{cookie:buyer})
    orderId=(await res.json()).orderId
    expect((await post('payments/'+provider+'/session',{orderId},{cookie:buyer})).status).toBe(200)
    if (name === 'Creem') {
      expect((await (await post('payments/status',{orderId},{cookie:buyer})).json()).status).toBe('paid')
    } else {
      const event={type:'checkout.session.completed',livemode:false,data:{object:{
        id:'cs_1',payment_intent:'pi_1',client_reference_id:orderId,amount_total:900,currency:'usd',mode:'payment',payment_status:'paid' }}}
      const ts=Math.floor(Date.now()/1000)
      const sig=createHmac('sha256',env.STRIPE_WEBHOOK_SECRET).update(ts+'.'+JSON.stringify(event)).digest('hex')
      expect((await post('payments/stripe/webhook',event,{'stripe-signature':'t='+ts+',v1='+sig})).status).toBe(200)
    }
    await page.route('**/api/**',async route=>{
      const req=route.request(), url=new URL(req.url()), body=req.postDataBuffer()
      const headers=await req.allHeaders()
      if (headers.origin===baseURL) headers.origin=origin
      headers.cookie=cookie // Production cookie stays in the in-process HTTPS fixture.
      const r=await api(new Request(origin+url.pathname+url.search,{method:req.method(),headers,body:body&&Uint8Array.from(body)}))
      await route.fulfill({status:r.status,headers:Object.fromEntries(r.headers),body:Buffer.from(await r.arrayBuffer())})
    })
    await page.addInitScript(mobile=>{
      localStorage.setItem('theme', mobile ? 'dark' : 'light')
    },mobile)
    if (mobile) await page.setViewportSize({width:390,height:844})
    await openFixture(page, (mobile ? '/zh' : '') + '/admin/orders')
    await page.getByRole('button',{name:'spark',exact:true}).click()
    const d=page.getByRole('dialog')
    const panel=d.getByRole('region',{name:name + (mobile ? ' 全额退款':' full refund')})
    const check=panel.getByRole('button',{name:mobile ? '向 '+name+' 核对':'Check with '+name})
    await expect(panel).toContainText(mobile ? '尚未向 '+name+' 核对':'Not checked with '+name)
    await check.click()
    const submit=panel.getByRole('button',{name:mobile ? /全额退回/ : /^Refund \$/})
    await expect(submit).toBeEnabled()
    await submit.click()
    const confirm=page.getByRole('alertdialog')
    await expect(confirm.getByRole('button',{name: mobile ? '取消' : 'Cancel'})).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(confirm).toBeHidden()
    expect(submitted).toBe(0)
    await submit.click()
    await confirm.getByRole('button',{name:mobile?'确认':'Confirm',exact:true}).click()
    const rejection = mobile ? 'Creem 可用余额不足' : 'insufficient available balance'
    await expect(panel).toContainText(name === 'Creem' ? rejection : mobile?'已保留请求，渠道结果未知':'Pending at Stripe')
    expect(submitted).toBe(1)
    await expect(submit).toHaveCount(0)
    if (name === 'Creem') {
      await expect(panel).toContainText(traceId)
      await expect(panel).not.toContainText('private@example.invalid')
      await expect(panel.getByRole('link',{name:mobile?'查看可用余额':'View available balance'})).toHaveAttribute('href','https://www.creem.io/dashboard/balances')
      await expect(panel.getByRole('link',{name:mobile?'核对原交易':'Review original payment'})).toHaveAttribute('href','https://www.creem.io/dashboard/payments')
      await fit(page)
    }
    if (mobile || name === 'Creem') {
      if (name === 'Stripe') await expect(panel).toContainText('不要再次发起退款')
      await page.keyboard.press('Escape')
      await page.getByRole('button',{name:'spark',exact:true}).click()
      await expect(panel).toContainText(name === 'Creem' ? rejection : '已保留请求，渠道结果未知')
      const reread=page.waitForResponse(r=>r.url().endsWith('/payments/'+provider+'/refund') && r.request().postDataJSON().action==='check')
      await check.click()
      expect((await (await reread).json()).state).toBe(name === 'Creem' ? 'failed' : 'unknown')
      await expect(submit).toHaveCount(0)
      expect(submitted).toBe(1)
    }
    settled=true
    await check.click()
    await expect(panel).toContainText(mobile?'渠道已全额退款':'Full refund confirmed by '+name)
    await expect(panel).toContainText(mobile?'积分收回 100':'Credits reversed 100')
    if (name === 'Stripe') await expect(panel).toContainText('re_1')
    else {
      await expect(panel).not.toContainText(rejection)
      await expect(panel).not.toContainText(traceId)
    }
    expect(submitted).toBe(1)
    await fit(page)
  } finally { await page.unrouteAll({behavior:'wait'}); globalThis.fetch=original; await db.close() }
})
