import { enabled, product } from '../src/product.ts'
import {siteCookieName} from '../src/contracts/site-origin.ts'
// 构建完后分别运行：node tests/start-gate.mjs node <Nitro Node 入口>
//                   node tests/start-gate.mjs d1 <Nitro Worker 的 wrangler.json>
// 只启动临时本地沙盒。首次请求到重启后的复读均经过真实 HTTP，不 mock 应用路由。
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import { resolve, dirname, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium } from '@playwright/test'

const [target, entry, option] = process.argv.slice(2)
const acquisition = option === '--acquisition' ? await import('./acquisition-gate.mjs') : null
const signer=acquisition ? (await import('./google-identity.ts')).googleFixture('gate-client','social-gate@example.invalid') : null
const oidc=signer ? {key:signer.key,token:signer.issue()} : null
const bootInvite=randomUUID()+randomUUID()
const authGate=option==='--identity'
const identity = authGate ? {EMAIL_OTP_ENABLED:'true',TENON_REGISTRATION:'invite',TENON_BOOTSTRAP_INVITE:bootInvite,ADMIN_EMAIL:'owner@example.invalid'} : acquisition ? {GOOGLE_CLIENT_ID:'gate-client',GOOGLE_CLIENT_SECRET:'fixture-only'} : {}
assert(entry && ['node','d1'].includes(target), 'Usage: node tests/start-gate.mjs (node|d1) BUILT_ENTRY_OR_CONFIG')
const marker = randomUUID()
const socket = createServer().listen(0,'127.0.0.1')
await once(socket,'listening')
const port = socket.address().port
await new Promise(resolve => socket.close(resolve))
const origin = 'http://127.0.0.1:' + port
await mkdir('.data', { recursive: true })
const dir = await mkdtemp(resolve('.data', 'start-gate-' + target + '-'))
const outbound = []
let browser, server

async function start() {
  if (target === 'node') {
    const allowed = ['path','systemroot','windir','temp','tmp','tmpdir','userprofile','localappdata','home']
    const system = Object.fromEntries(Object.entries(process.env).filter(([k]) => allowed.includes(k.toLowerCase())))
    const guard = `const f=globalThis.fetch;globalThis.fetch=(r,o)=>{const u=new URL(r.url??r);if(u.origin!==${JSON.stringify(origin)}){console.error('TENON_GATE_BLOCKED_EGRESS '+u.origin);throw Error('Nonlocal request blocked')}return f(r,o)};`
    const identityGuard=acquisition ? `const fixture=${acquisition.syntheticIdentity.toString()};const g=globalThis.fetch;globalThis.fetch=async(r,o)=>{const req=new Request(r,o);return await fixture(req,${JSON.stringify(oidc)})??g(r,o)};` : ''
    const child = spawn(process.execPath, ['--import', 'data:text/javascript,' + encodeURIComponent(guard+identityGuard), resolve(entry)], {
      windowsHide: true, stdio: ['ignore','pipe','pipe'], env: { ...system, ...identity,
        NITRO_HOST:'127.0.0.1', HOST:'127.0.0.1', PORT:String(port), NITRO_PORT:String(port),
        TENON_DATA_DIR:dir, TENON_SANDBOX:'true', APP_URL:origin, NODE_ENV:'production' },
    })
    let log = ''
    const closed = once(child,'close')
    for (const stream of [child.stdout, child.stderr]) stream.on('data', bytes => {
      log = (log + bytes).slice(-8192)
      if (log.includes('TENON_GATE_BLOCKED_EGRESS') && !outbound.includes('Node outbound fetch')) outbound.push('Node outbound fetch')
    })
    server = { close: async () => { child.kill(); await closed } }
    for (let i=0;i<150;i++) {
      assert(child.exitCode === null, 'Node exited: ' + log)
      try {
        const r = await fetch(origin+'/api/state', {signal:AbortSignal.timeout(2500)})
        if (r.ok && (await r.json()).sandbox === true) return
      } catch {}
      await delay(200)
    }
    throw Error('Node sandbox did not become ready: '+log)
  }
  const { unstable_getMiniflareWorkerOptions } = await import('wrangler')
  const { workerOptions:w, main, externalWorkers } = unstable_getMiniflareWorkerOptions(resolve(entry))
  assert(main && /\.[mc]?js$/.test(main), 'Expected a built JavaScript Worker entry')
  assert(w.d1Databases?.DB && !w.d1Databases.DB.remoteProxyConnectionString, 'Expected a local D1 binding')
  assert.equal(externalWorkers.length, 0, 'Unexpected external Worker dependency')
  const { Miniflare, convertV4MiniflareOptions } = createRequire(import.meta.resolve('wrangler'))('miniflare')
  // Nitro 已分块输出，无须重新打包。按平台模块类型向 workerd 提供原始编译产物。
  const root=dirname(main), modules=[{type:'ESModule',path:main}]
  for (const file of await readdir(root,{recursive:true,withFileTypes:true})) {
    if (!file.isFile()) continue
    const path=join(file.parentPath,file.name)
    if (path === main || path === resolve(entry)) continue
    const type=/\.m?js$/.test(path)?'ESModule':/\.cjs$/.test(path)?'CommonJS':
      /\.wasm$/.test(path)?'CompiledWasm':/\.(sql|txt|html)$/.test(path)?'Text':/\.bin$/.test(path)?'Data':null
    if(type) modules.push({type,path})
  }
  const mf = new Miniflare(convertV4MiniflareOptions({
    ...w, modulesRules:undefined, modules, modulesRoot:root,
    host:'127.0.0.1', port, cf:acquisition ? {country:'CA'} : false, resourcePersistencePath:dir,
    bindings:{ ...identity, TENON_SANDBOX:'true', APP_URL:origin },
    async outboundService(req) { const response=await acquisition?.syntheticIdentity(req,oidc); if(response) return response; outbound.push(new URL(req.url).origin); return Response.error() },
  }))
  server = { close:() => mf.dispose(), db: () => mf.getD1Database('DB') }
  assert.equal((await mf.ready).origin, origin)
  assert.equal((await api('state')).sandbox, true)
}
async function stop() { if (server) { const instance=server; server=undefined; await instance.close() } }
async function api(path, input, cookie='', status=200) {
  const res = await fetch(origin+'/api/'+path, {
    method:input === undefined ? 'GET' : 'POST', redirect:'error', signal:AbortSignal.timeout(30000),
    headers:{origin, cookie, 'content-type':'application/json', 'idempotency-key':randomUUID()},
    body:JSON.stringify(input),
  })
  assert.equal(res.status,status,path+' HTTP '+res.status)
  const data=await res.json()
  if (path.startsWith('auth/otp/')) {
    assert.match(res.headers.get('cache-control') ?? '',/no-store/i)
    assert.equal(data.token,undefined)
    if (status!==200) assert.equal(res.headers.has('set-cookie'),false)
    if (status===429) {
      assert.equal(Number(res.headers.get('retry-after')),data.retryAfter)
      assert.ok(data.retryAfter > 0 && data.retryAfter <= 60)
    }
  }
  if (status===200 && ['auth/register','auth/login','auth/otp/verify'].includes(path)) {
    const value=res.headers.getSetCookie().find(v=>v.startsWith(siteCookieName(new URL(origin),'better-auth.session_token')+'='))
    assert.match(value ?? '', /;\s*HttpOnly\b/i, 'Expected an HTTP-only login session')
    assert.equal(data.token,undefined)
    return {...data, cookie:value.split(';')[0]}
  }
  return data
}
const zhTag = /^zh(?:-cn|-hans(?:-cn)?)?$/i
const secondPage = product.home === '/docs' ? '/terms' : '/docs'
const enTag = /^en(?:-us)?$/i
const han = /\p{Script=Han}/u
async function publicPages() {
  browser = await chromium.launch({channel:process.env.PLAYWRIGHT_CHANNEL || undefined})
  const context = await browser.newContext({javaScriptEnabled:false, locale:'fr-FR', serviceWorkers:'block'})
  await context.route('**/*', route => {
    const url = new URL(route.request().url())
    if (url.origin === origin) return route.continue()
    outbound.push(url.origin)
    return route.abort()
  })
  const page = await context.newPage()
  for (const [en,zh] of [['/','/zh/'],[secondPage,'/zh'+secondPage]]) {
    for (const path of [en,zh]) {
      const chinese = path === zh
      const response = await page.goto(origin+path)
      assert.equal(response.status(),200,path)
      if (target === 'd1') assert.match(response.headers()['cache-control'] ?? '', /private, no-store/i)
      assert.equal(page.url(),origin+path,path+' changed URL')
      assert.match(response.headers()['content-type'],/^text\/html\b/i)
      assert.match(await page.locator('html').getAttribute('lang'),chinese ? zhTag : enTag)
      const h1=page.locator('h1:visible').first()
      assert(await h1.count(),path+' has no visible page heading without JavaScript')
      const heading=(await h1.innerText()).trim()
      const body=(await page.locator('body').innerText()).trim()
      assert(body.length > heading.length + 20,path+' has no useful text beyond its heading')
      if (chinese) assert(han.test(body),path+' contains no visible Chinese')
      else { assert.match(body, /\b[A-Za-z]{2,}\s+[A-Za-z]{2,}\b/); assert(!han.test(heading),path+' has a Chinese heading') }
      const canonical=page.locator('head link[rel~="canonical"]')
      assert.equal(await canonical.count(),1)
      assert.equal(await canonical.getAttribute('href'),origin+path)
      const alternates=await page.locator('head link[rel~="alternate"][hreflang]').evaluateAll(tags =>
        tags.map(t=>[t.getAttribute('hreflang'),t.getAttribute('href')]))
      for (const [tag,destination] of [[enTag,en],[zhTag,zh],[/^x-default$/i,en]]) {
        assert.deepEqual(alternates.filter(([k])=>tag.test(k)).map(([,v])=>v),[origin+destination],path+' '+tag)
      }
      assert(!/\b(?:none|noindex)\b/i.test([response.headers()['x-robots-tag'], ...await page.locator('meta[name="robots" i]').evaluateAll(m=>m.map(n=>n.content))].join(',')))
      console.log('  no-JS',path,JSON.stringify(heading))
    }
  }
  const file = async (path,type) => {
    const r=await fetch(origin+path,{redirect:'error'})
    assert.equal(r.status,200,path)
    assert.match(r.headers.get('content-type') ?? '',type,path)
    return r.text()
  }
  const robots=await file('/robots.txt',/^text\/plain\b/i)
  assert.match(robots,/^user-agent:\s*\*\s*$/im); assert.match(robots,/^disallow:\s*\/api\/?\s*$/im)
  const locations=[...(await file('/sitemap.xml',/^(?:text|application)\/xml\b/i)).matchAll(/<loc>([^<]+)<\/loc>/g)].map(m=>m[1])
  for (const path of ['/','/zh/',secondPage,'/zh'+secondPage]) assert(locations.includes(origin+path),'Sitemap omits '+path)
  assert.equal(locations.length,new Set(locations).size,'Duplicate sitemap locations')
  for (const loc of locations) {
    const u=new URL(loc); assert.equal(u.origin,origin)
    assert(!/^\/(?:zh\/)?(?:api|admin|settings|billing|inbox)(?:\/|$)/.test(u.pathname),'Private sitemap location '+u.pathname)
  }
  const llms=await file('/llms.txt',/^text\/(?:plain|markdown)\b/i)
  assert.match(llms,/^#\s+\S/m); assert.match(llms,/\[[^\]]+\]\([^)]+\)/)
  console.log('  discovery: robots.txt,',locations.length,'sitemap locations, llms.txt')
}
try {
  await start()
  assert.equal((await api('state')).sandbox,true)
  for (const asset of ['/assets/missing-9a12.js','/assets/missing-9a12.css']) {
    const missing = await fetch(origin+asset)
    assert.equal(missing.status,404)
    assert.match(missing.headers.get('cache-control')??'',/no-store/i)
    await missing.body?.cancel()
  }
  // SSR 失败也继续验证账户与重启持久化；任何一项失败都不能通过总验收。
  if(authGate) {
    const owner={email:'owner@example.invalid',name:'Owner',password:randomUUID()}
    const b={email:'reader@example.invalid',name:'Reader',password:randomUUID()}
    await api('auth/register',b,'',403)
    const a=await api('auth/register',{...owner,invite:bootInvite})
    await api('auth/verify',{token:new URL(a.previewUrl,origin).searchParams.get('token')},a.cookie)
    const invite=await api('auth/admin/invitations',{days:1},a.cookie)
    const states=await Promise.all([b,{...b,email:'another@example.invalid'}].map(async person=>{
      const r=await fetch(origin+'/api/auth/register',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({...person,invite:invite.invite})})
      return {person,r,status:r.status}
    }))
    assert.equal(states.filter(s=>s.status===200).length,1,'Only one invitation can grant a workspace')
    assert(states.every(s=>[200,403,409].includes(s.status)),states.map(s=>s.status).join(','))
    const {r,person}=states.find(s=>s.status===200)
    const cookie=r.headers.getSetCookie().find(v=>v.startsWith(siteCookieName(new URL(origin),'better-auth.session_token')+'=')).split(';')[0]
    const {user}=await r.json()
    assert.equal((await api('state',undefined,cookie)).user.id,user.id)
    const replacement=randomUUID()
    await api('auth/admin/password',{userId:user.id,password:owner.password,newPassword:replacement},a.cookie)
    assert.equal((await api('state',undefined,cookie)).user,null)
    await api('auth/login',person,'',401)
    const logged=await api('auth/login',{...person,password:replacement})
    assert.equal((await api('state')).emailOtpEnabled,true)
    const email='otp-reader@example.invalid'
    const {previewCode:otp}=await api('auth/otp/send',{email})
    assert.match(otp,/^\d{6}$/)
    await api('auth/otp/send',{email},'',429)
    await api('auth/otp/verify',{email,otp:otp==='000000'?'111111':'000000'},'',401)
    const gated=await api('auth/otp/verify',{email,otp},'',403)
    assert.equal(gated.errorCode,'invitation_required')
    const extra=await api('auth/admin/invitations',{days:1},a.cookie)
    await stop();await start()
    const verified=await api('auth/otp/verify',{email,otp,invite:extra.invite})
    assert.equal(verified.user.email,email)
    assert.equal(verified.user.verified,true)
    assert.equal((await api('state',undefined,verified.cookie)).user.id,verified.user.id)
    await api('auth/otp/verify',{email,otp},'',401)
    await api('auth/logout',{},verified.cookie)
    assert.equal((await api('state',undefined,verified.cookie)).user,null)
    console.log('  Email OTP cooldown, invitation, restart, secure session, single use, logout')
    assert.equal((await api('state',undefined,logged.cookie)).user.id,user.id)
    await api('auth/logout',{},logged.cookie)
    assert.equal((await api('state',undefined,logged.cookie)).user,null)
    assert.deepEqual(outbound,[])
    console.log('PASS',target,'real HTTP invitation race + admin reset + revocation + login persistence + logout without external traffic')
  } else if(acquisition) {
    browser=await chromium.launch({channel:process.env.PLAYWRIGHT_CHANNEL || undefined})
    const query=async (sql,...params)=>{
      if(server.db) return (await (await server.db()).prepare(sql).bind(...params).all()).results
      const {DatabaseSync}=await import('node:sqlite')
      const db=new DatabaseSync(join(dir,'tenon.sqlite'),{readOnly:true})
      try{return db.prepare(sql).all(...params)}finally{db.close()}
    }
    await acquisition.acquisitionGate({browser,origin,api,query,outbound,target})
  } else {
  let publicFailure
  try { await publicPages() } catch (error) { publicFailure=error; console.error('SSR/discovery failed:',error.message) }
  const account = name => ({email:name+'-'+marker+'@example.invalid',name,password:randomUUID()})
  await api('auth/register',account('bootstrap'))
  const person=account('reader'), {user}=await api('auth/register',person)
  assert.equal(user.role,'user')
  const {cookie}=await api('auth/login',{email:person.email,password:person.password})
  assert.equal((await api('state',undefined,cookie)).user.id,user.id)
  const form={subject:'Local acceptance '+marker,body:'Synthetic only'}
  let id
  if (enabled('support')) {
    await api('actions/ticket.open',form,'',401)
    id = (await api('actions/ticket.open',form,cookie)).id
    assert(id)
  }
  const verify = async () => {
    assert.equal((await api('state')).user,null)
    assert.equal((await api('state',undefined,cookie)).user.id,user.id)
    const account = await fetch(origin+'/zh/settings',{headers:{cookie},redirect:'manual'})
    assert.equal(account.status,200)
    assert.match(account.headers.get('cache-control') ?? '',/private, no-store/i)
    const document = await account.text()
    assert(document.includes(person.email) && document.includes('账户概览'), 'Expected the signed-in SSR account')
    assert(!document.includes('id="auth-title"') && !document.includes(cookie.split('=')[1]),'Unexpected login form or exposed session')
    const view = await api('session?page=%2Fzh%2Fsettings',undefined,cookie)
    assert.equal(view.user.id,user.id)
    assert.equal(view.page.info.zh,true)
    assert.equal(view.admin,undefined)
    if (!enabled('support')) return
    await api('actions/my.tickets',{},'',401)
    const {items}=await api('actions/my.tickets',{},cookie)
    assert.deepEqual(items.map(row=>[row.id,row.subject]), [[id,form.subject]])
    assert.equal(items[0].messages[0].body,form.body)
    if (server.db) {
      const db=await server.db()
      assert.equal((await db.prepare('SELECT subject FROM tickets WHERE id=?').bind(id).first()).subject,form.subject)
    }
  }
  await verify()
  await stop(); await start(); await verify()
  await api('auth/logout',{},cookie)
  assert.equal((await api('state',undefined,cookie)).user,null)
  const gated = await fetch(origin+'/zh/settings',{headers:{cookie},redirect:'manual'})
  assert.equal(gated.status,307)
  assert.equal(new URL(gated.headers.get('location'),origin).href,origin+'/zh/sign-in?callbackUrl=%2Fsettings')
  assert.match(gated.headers.get('cache-control') ?? '',/no-store/i)
  await stop()
  assert.deepEqual(outbound,[],'Unexpected outbound requests')
  console.log('  session' + (id ? ' + private ticket' : '') + ' persisted across restart, logout invalidated session, no blocked outbound fetch')
  if (publicFailure) throw publicFailure
  console.log('PASS',target)
  }
} finally {
  try { await browser?.close() } finally { try { await stop() } finally { await rm(dir,{recursive:true,force:true,maxRetries:4}) } }
}
