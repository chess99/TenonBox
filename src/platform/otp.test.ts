import assert from 'node:assert/strict'
import test from 'node:test'
import type { D1Database } from '@cloudflare/workers-types'
import { sql } from 'drizzle-orm'
import { enabled } from '../product.ts'
import { enabledEmailOtp, otpLimitId } from './identity/otp.ts'
import { fixture, fixtureDb, identityTestConfig, origin, other, person } from './fixtures.ts'
import { openD1 } from './db/runtime.ts'
import { publicPageData } from './seo.ts'
import type { RelationalDb } from './storage.ts'

const send = 'auth/otp/send', verify = 'auth/otp/verify', {email} = person
const sandbox = {TENON_SANDBOX:'true', EMAIL_OTP_ENABLED:'true'}
const configured = {EMAIL_OTP_ENABLED:'true', EMAIL_FROM:'noreply@example.org', RESEND_API_KEY:'fixture-only', EMAIL_REPLY_TO:'support@example.org'}
const wrong = (code:string) => code==='000000'?'111111':'000000'
async function codeOf(response:Response) {
  assert.equal(response.status,200,await response.clone().text())
  assert.equal(response.headers.get('cache-control'),'no-store')
  const data = await response.json()
  assert.equal(data.expiresIn,300)
  assert.equal(data.retryAfter,60)
  assert.match(data.previewCode,/^\d{6}$/)
  return data.previewCode as string
}
async function release(store:RelationalDb, email:string) {
  const key = await otpLimitId(identityTestConfig,'email',email)
  await store.atomic([{query:sql`UPDATE tenon_limits SET until_ms=0 WHERE id=${key}`,expected:1}])
}

test('邮件验证码开关、发信条件与浏览器边界同时生效', async t=>{
  assert.equal(enabledEmailOtp({...configured,...identityTestConfig}),true)
  assert.equal(enabledEmailOtp({...configured,...identityTestConfig,EMAIL_FROM:''}),false)
  assert.equal(enabledEmailOtp({...configured,...identityTestConfig,BETTER_AUTH_SECRET:''}),false)
  assert.equal(enabledEmailOtp({...sandbox,EMAIL_OTP_ENABLED:'no'}),false)
  const {db,execute}=await fixture({...sandbox,EMAIL_OTP_ENABLED:'false'})
  t.after(()=>db.close())
  assert.equal((await (await execute('state')).json()).emailOtpEnabled,false)
  for (const action of [send,verify]) assert.equal((await execute(action,{email})).status,404)
  const active=fixtureDb(db,sandbox)
  assert.equal((await (await active.execute('state')).json()).emailOtpEnabled,true)
  assert.equal((await active.execute(send,{email},{authorization:'Bearer fake'})).status,403)
  assert.equal((await active.execute(send,{email},{origin:'https://untrusted.invalid'})).status,403)
  assert.equal((await active.execute(send,{email:'x@example.org,other@example.org'})).status,400)
  assert.equal((await active.execute('identity/email-otp/send-verification-otp',{email,type:'sign-in'})).status,404)
})

async function race(db: RelationalDb) {
  const {execute} = fixtureDb(db,sandbox)
  const otherRequest = fixtureDb(db,sandbox).execute
  const replies=await Promise.all([execute(send,{email}),otherRequest(send,{email:' '+email.toUpperCase()+' '})])
  assert.deepEqual(replies.map(r=>r.status).sort(),[200,429])
  const blocked=replies.find(r=>r.status===429)!
  const after=Number(blocked.headers.get('retry-after'))
  assert.ok(after>0 && after<=60)
  assert.equal((await blocked.json()).retryAfter,after)
  const otp=await codeOf(replies.find(r=>r.ok)!)
  const input={email,otp,name:'Mailbox owner'}
  const result=await Promise.all([execute(verify,input),otherRequest(verify,input)])
  assert.deepEqual(result.map(r=>r.status).sort(),[200,401])
  const winner=result.find(r=>r.ok)!
  const body=await winner.json()
  assert.deepEqual(Object.keys(body).sort(),['ok','user'])
  assert.equal(body.user.name,input.name)
  assert.equal(body.user.verified,true)
  const cookie=winner.headers.getSetCookie().find(c=>c.includes('better-auth.session_token='))!
  assert.match(cookie,/HttpOnly/i)
  assert.equal((await (await execute('state',undefined,{cookie:cookie.split(';')[0]})).json()).user.id,body.user.id)
  assert.equal((await execute(verify,input)).status,401)
}
test('SQLite 并发发送与重复核销只有一次成功',async t=>{
  const {db}=await fixture(sandbox)
  t.after(()=>db.close())
  await race(db)
})
test('本地 D1 的不同请求共用冷却和一次性核销记录',async t=>{
  const {getPlatformProxy}=await import('wrangler')
  const proxy=await getPlatformProxy<{DB:D1Database}>({persist:false,remoteBindings:false,envFiles:[]})
  t.after(()=>proxy.dispose())
  await race(await openD1(proxy.env.DB,'sandbox'))
})

test('验证码摘要不记录邮箱与明码，3 次输错后失效，过期码拒绝登录', async t=>{
  const {db,execute} = await fixture(sandbox)
  t.after(()=>db.close())
  const otp=await codeOf(await execute(send,{email}))
  const [verification]=await db.unit(tx=>tx.rows(sql`SELECT identifier,value FROM identity_verifications`))
  assert.notEqual(verification.identifier,'sign-in-otp-'+email)
  assert.ok(!String(verification.identifier).includes(email))
  assert.notEqual(String(verification.value).split(':')[0],otp)
  for(let i=0;i<3;i++) assert.equal((await execute(verify,{email,otp:wrong(otp)})).status,401)
  const rejected=await execute(verify,{email,otp},{'x-tenon-language':'en'})
  assert.equal(rejected.status,401)
  assert.match((await rejected.json()).error,/attempts|expired/i)
  await release(db,email)
  const fresh=await codeOf(await execute(send,{email}))
  await db.atomic([{query:sql`UPDATE identity_verifications SET expires_at=0`,expected:1}])
  assert.equal((await execute(verify,{email,otp:fresh})).status,401)
})

test('邀请码仅在首次成功开通时消耗，缺码或无效时可补填，已有账户无需邀请码',async t=>{
  const {db,execute,register}=await fixture(sandbox)
  t.after(()=>db.close())
  const owner=await register()
  const token=new URL(owner.previewUrl,origin).searchParams.get('token')
  await execute('auth/verify',{token},owner.headers)
  const {invite}=await (await execute('auth/admin/invitations',{days:1},owner.headers)).json()
  const gated=fixtureDb(db,{...sandbox,TENON_REGISTRATION:'invite'}).execute
  const email=other.email, otp=await codeOf(await gated(send,{email}))
  const bad=await gated(verify,{email,otp:wrong(otp)})
  assert.equal(bad.status,401)
  assert.equal((await bad.json()).errorCode,undefined)
  for(const supplied of [undefined,'missing'.repeat(5)]){
    const required=await gated(verify,{email,otp,invite:supplied})
    assert.equal(required.status,403)
    assert.equal((await required.json()).errorCode,'invitation_required')
  }
  const [before]=await db.unit(tx=>tx.rows(sql`SELECT used_count FROM identity_invitations`))
  assert.equal(before.used_count,0)
  const ok=await gated(verify,{email,otp,invite})
  assert.equal(ok.status,200,await ok.clone().text())
  const id=(await ok.json()).user.id
  await release(db,email)
  const next=await codeOf(await gated(send,{email}))
  assert.equal((await (await gated(verify,{email,otp:next})).json()).user.id,id)
  const [after]=await db.unit(tx=>tx.rows(sql`SELECT used_count FROM identity_invitations`))
  assert.equal(after.used_count,1)
})

test('认领未验证邮箱清理旧凭据、重置链接与个人令牌，已验证用户保留密码，停用账户不可登录',async t=>{
  const {db,execute,register}=await fixture(sandbox)
  t.after(()=>db.close())
  const owner=await register(), existing=await register(other)
  const email=other.email
  const oldLink=await (await execute('auth/forgot',{email})).json()
  const oldToken=new URL(oldLink.previewUrl,origin).searchParams.get('token')
  const personal=enabled('agents') && (await (await execute('actions/agent.create',{name:'old access',scopes:['my.agents']},existing.headers)).json()).token
  if(enabled('agents'))assert.ok(personal)
  const otp=await codeOf(await execute(send,{email}))
  const proof=await execute(verify,{email,otp})
  assert.equal(proof.status,200,await proof.clone().text())
  const user=(await proof.json()).user
  assert.equal(user.id,existing.user.id)
  assert.equal(user.verified,true)
  assert.equal((await (await execute('state',undefined,existing.headers)).json()).user,null)
  assert.equal((await execute('auth/login',other)).status,401)
  assert.equal((await execute('auth/reset',{token:oldToken,password:other.password})).status,400)
  if(personal)assert.equal((await execute('actions/my.agents',{},{authorization:'Bearer '+personal})).status,401)
  const token=new URL(owner.previewUrl,origin).searchParams.get('token')
  assert.equal((await execute('auth/verify',{token},owner.headers)).status,200)
  const verified=await codeOf(await execute(send,person))
  assert.equal((await execute(verify,{email:person.email,otp:verified})).status,200)
  assert.equal((await execute('auth/login',person)).status,200)
  assert.equal((await execute('actions/user.update',{id:user.id,disabled:true},owner.headers)).status,200)
  await release(db,email)
  const disabled=await codeOf(await execute(send,{email}))
  assert.equal((await execute(verify,{email,otp:disabled})).status,403)
})

test('Resend 接收后才轮换，失败保留旧码，正式响应与日志不泄露验证码或邮箱',async t=>{
  const {db,execute}=await fixture(configured)
  t.after(()=>db.close())
  const messages: {subject:string;text:string;html:string;reply_to:string}[]=[]
  const logs:string[]=[]
  t.mock.method(console,'error',(...items:unknown[])=>logs.push(JSON.stringify(items)))
  t.mock.method(globalThis,'fetch',async (url:string,init:RequestInit)=>{
    assert.equal(url,'https://api.resend.com/emails')
    messages.push(JSON.parse(String(init.body)))
    return new Response(null,{status:messages.length===1?202:503})
  })
  const response=await execute(send,{email},{'x-tenon-language':'en'})
  assert.deepEqual(await response.json(),{ok:true})
  const first=messages[0],otp=first.text.match(/\b\d{6}\b/)![0]
  assert.match(first.subject,/sign-in code/)
  assert.equal(first.reply_to,configured.EMAIL_REPLY_TO)
  assert.ok(first.html.includes(otp))
  await release(db,email)
  const failed=await execute(send,{email},{'x-tenon-language':'zh'})
  assert.equal(failed.status,503)
  assert.match(messages[1].subject,/登录验证码/)
  assert.ok(logs.some(entry=>entry.includes('otp_mail_failed') && entry.includes('503')))
  assert.ok(!logs.some(entry=>entry.includes(email)||entry.includes(otp)||entry.includes(configured.RESEND_API_KEY)))
  assert.equal((await execute(verify,{email,otp})).status,200)
})

test('Cloudflare Email 绑定支持验证码，成功重发后旧码不可用',async t=>{
  const codes:string[]=[]
  const EMAIL={send:async (message:unknown)=>{
    const content=message as {subject:string;text:string;replyTo:string}
    assert.match(content.subject,/ログインコード/)
    assert.equal(content.replyTo,configured.EMAIL_REPLY_TO)
    codes.push(content.text.match(/\b\d{6}\b/)![0])
    return {messageId:'fixture'}
  }}
  const {db,execute}=await fixture({...configured,EMAIL_PROVIDER:'cloudflare',EMAIL})
  t.after(()=>db.close())
  for(let i=0;i<2;i++){
    if(i)await release(db,email)
    const result=await execute(send,{email},{'x-tenon-language':'ja'})
    assert.deepEqual(await result.json(),{ok:true})
  }
  if(codes[0]!==codes[1])assert.equal((await execute(verify,{email,otp:codes[0]})).status,401)
  assert.equal((await execute(verify,{email,otp:codes[1]})).status,200)
})

test('签发后账户变化必须重新获取验证码，不能沿用注册前的登录许可',async t=>{
  const {db,execute,register}=await fixture(sandbox)
  t.after(()=>db.close())
  const otp=await codeOf(await execute(send,{email}))
  await register()
  assert.equal((await execute(verify,{email,otp})).status,401)
  assert.equal((await execute('auth/login',person)).status,200)
})

test('首次验证码注册保留推广归因，后续登录不重复发放注册权益', {skip:!enabled('affiliate')}, async t=>{
  const {db,execute,register}=await fixture(sandbox)
  t.after(()=>db.close())
  const partner=await register()
  const ref=(await (await execute('state',undefined,partner.headers)).json()).data.referralCode
  const email=other.email
  const login=async (ref?:string)=>{
    const otp=await codeOf(await execute(send,{email}))
    const result=await execute(verify,{email,otp,ref})
    assert.equal(result.status,200)
    return (await result.json()).user.id
  }
  const id=await login(ref)
  await release(db,email)
  assert.equal(await login(),id)
  const rows=await db.unit(t=>t.rows(sql`SELECT invited_by FROM referrals WHERE user_id=${id}`))
  assert.deepEqual(rows.map(r=>r.invited_by),[partner.user.id])
  const [count]=await db.unit(t=>t.rows(sql`SELECT count(*) AS n FROM audit_logs WHERE user_id=${id} AND operation='auth.register'`))
  assert.equal(count.n,1)
})

test('站点设置的 OTP 开关在首屏和接口即时生效，部署值优先',async t=>{
  const env={
    ...identityTestConfig,ADMIN_EMAIL:email,TENON_SETTINGS_ENABLED:'true',
    TENON_SETTINGS_KEY:(crypto.randomUUID()+crypto.randomUUID()).replaceAll('-',''),
    EMAIL_FROM:configured.EMAIL_FROM,RESEND_API_KEY:configured.RESEND_API_KEY,
  }
  let link='',code=''
  t.mock.method(globalThis,'fetch',async (url:string,init:RequestInit)=>{
    assert.equal(url,'https://api.resend.com/emails')
    const {text}=JSON.parse(String(init.body))
    if(text.includes('?token='))link=text.split('\n')[1]
    else code=text.match(/\b\d{6}\b/)[0]
    return new Response(null,{status:202})
  })
  const {db,execute,register}=await fixture(env)
  t.after(()=>db.close())
  const owner=await register()
  const token=new URL(link).searchParams.get('token')
  assert.equal((await execute('auth/verify',{token},owner.headers)).status,200)
  const save=(value:string)=>execute('admin/settings',{id:'EMAIL_OTP_ENABLED',value,password:person.password},owner.headers)
  assert.equal((await save('yes')).status,400)
  assert.equal((await save('true')).status,200)
  const loginPage=async()=>(await publicPageData(new URL(origin+'/sign-in'),db,env)).state
  assert.equal((await loginPage()).emailOtpEnabled,true)
  const locked=fixtureDb(db,{...env,EMAIL_OTP_ENABLED:'false'}).execute
  assert.equal((await locked(send,{email})).status,404)
  assert.equal((await execute(send,{email})).status,200)
  assert.ok(code)
  assert.equal((await save('false')).status,200)
  assert.equal((await loginPage()).emailOtpEnabled,false)
  assert.equal((await (await execute('state')).json()).emailOtpEnabled,false)
  assert.equal((await execute(verify,{email,otp:code})).status,404)
})

test('邮箱已认领但旧凭据清理中断时拒绝会话、令牌和重置链接，验证码重试可完成开通', async t => {
  const {db, execute, register} = await fixture(sandbox)
  t.after(() => db.close())
  await register()
  const {user, headers} = await register(other)
  const email = user.email
  const recovery = await (await execute('auth/forgot',{email})).json()
  const token = new URL(recovery.previewUrl, origin).searchParams.get('token')
  const personal = enabled('agents') && (await (await execute('actions/agent.create',
    { name:'Pending claim', scopes:['my.agents'] }, headers)).json()).token
  // 模拟邮箱证明落库后、业务钩子提交前的主机中断。
  await db.atomic([{query:sql`UPDATE users SET verified=1 WHERE id=${user.id} AND verified_at IS NULL`,expected:1}])
  assert.equal((await (await execute('state',undefined,headers)).json()).user, null)
  assert.equal((await execute('auth/reset',{token,password:other.password})).status, 400)
  const checkToken = () => execute('actions/my.agents',{}, {authorization:'Bearer '+personal})
  if (enabled('agents')) {
    assert.ok(personal)
    assert.equal((await checkToken()).status, 401)
  }
  const otp = await codeOf(await execute(send,{email}))
  const claimed = await execute(verify,{email,otp})
  assert.equal(claimed.status,200)
  assert.equal((await claimed.json()).user.id,user.id)
  if (personal) assert.equal((await checkToken()).status, 401)
  assert.equal((await execute('auth/reset',{token,password:other.password})).status,400)
})
