import {siteCookieName} from '../src/contracts/site-origin.ts'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

// The app receives fixture responses entirely inside the local test harness. No identity provider is contacted.
export async function syntheticIdentity(req, testIdentity) {
  const url=new URL(req.url)
  if (!['https://oauth2.googleapis.com/token','https://www.googleapis.com/oauth2/v3/certs'].includes(url.href)) return
  if (req.headers.has('cookie') || req.headers.has('referer') || url.search) throw Error('Unexpected identity data')
  if (url.hostname==='oauth2.googleapis.com') {
    const body=new URLSearchParams(await req.text())
    if (body.get('code')!=='gate-code' || !body.get('code_verifier') ||
      !body.get('redirect_uri')?.endsWith('/api/identity/callback/google')) throw Error('Unexpected token request')
    return Response.json({access_token:'gate-access',token_type:'Bearer',expires_in:300,id_token:testIdentity.token})
  }
  return Response.json({keys:[testIdentity.key]})
}

export async function acquisitionGate({browser,origin,api,query,outbound,target}) {
  const cookieName = name => siteCookieName(new URL(origin),name)
  const person=name=>({email:name+'@example.invalid',name,password:randomUUID()})
  const admin=await api('auth/register',person('bootstrap'))
  const partner=await api('auth/register',person('partner'))
  const req=await api('actions/affiliate.apply',{reason:'Weekly newsletter'},partner.cookie)
  await api('actions/affiliate.review',{id:req.id,approve:true},admin.cookie)
  const {id:channel}=await api('actions/affiliate.channel',{label:'Newsletter'},partner.cookie)
  const own=(await api('state',undefined,admin.cookie)).data.referralCode
  const sentinel='SOURCE-SENTINEL-PRIVATE'
  async function context(javaScriptEnabled=false,storageState) {
    const c=await browser.newContext({javaScriptEnabled,storageState,serviceWorkers:'block'})
    await c.route('**/*',route=>{
      if(new URL(route.request().url()).origin===origin) return route.continue()
      outbound.push(new URL(route.request().url()).origin)
      return route.abort()
    })
    return c
  }
  const nojs=await context()
  try {
    const page=await nojs.newPage()
    await page.goto(origin+'/zh/privacy')
    const submitted=page.waitForResponse(r=>r.url()===origin+'/api/acquisition/preferences')
    await page.locator('input[name=measure][value="1"]').check()
    await page.locator('form[action="/api/acquisition/preferences"] button').click()
    const chosen=await submitted
    assert.equal(chosen.status(),303,'native preferences POST: '+chosen.status()+' / '+page.url())
    assert.equal(await page.locator('input[name=measure]:checked').inputValue(),'1')
    console.log('  no-JS privacy preferences saved')
    await page.goto(origin+'/zh/docs?ref='+channel+'&utm_source=newsletter&utm_medium=email&utm_campaign='+sentinel+'&email='+sentinel,
      {referer:'https://github.com/private/'+sentinel})
    assert.equal(page.url(),origin+'/zh/docs')
    assert(!await page.locator('html').innerHTML().then(s=>s.includes(sentinel)))
    const stamp=(await nojs.cookies()).find(c=>c.name===cookieName('tenon_invite'))
    assert(stamp?.httpOnly && stamp.sameSite==='Lax' && stamp.path==='/')
    assert(stamp.expires-Date.now()/1000>29.9*86400)
    const first=stamp.value
    await page.goto(origin+'/pricing?ref='+own)
    assert.equal((await nojs.cookies()).find(c=>c.name===cookieName('tenon_invite')).value,first)
    await page.goto(origin+'/zh/help')
    console.log('  localized landing persisted first invitation')
    const store=await nojs.storageState()
    const c=await context(true,store)
    try {
      const browserPage=await c.newPage(), buyer=person('reader')
      const failures=[]
      browserPage.on('pageerror',e=>failures.push(e.name+': '+e.message.slice(0,160)))
      browserPage.on('response',r=>{if(r.status()>=400) failures.push(r.status()+' '+new URL(r.url()).pathname)})
      browserPage.on('requestfailed',r=>failures.push('failed '+new URL(r.url()).pathname))
      const hydration=browserPage.waitForResponse(r=>new URL(r.url()).pathname==='/api/state' && r.ok(),{timeout:15000}).catch(()=>null)
      await browserPage.goto(origin+'/register')
      assert(await hydration,'registration page failed to hydrate: '+JSON.stringify(failures))
      for(const k of ['name','email','password'])await browserPage.locator('form input[name='+k+']').fill(buyer[k])
      const completed=browserPage.waitForResponse(r=>new URL(r.url()).pathname==='/api/auth/register')
      await browserPage.locator('form button').first().click()
      const res=await completed
      assert.equal(res.status(),200)
      const {user}=await res.json()
      assert.equal((await query('SELECT invited_by FROM referrals WHERE user_id=?',user.id))[0].invited_by,partner.user.id)
      const [capture]=await query('SELECT source,medium,campaign,referrer,country FROM signup_origins WHERE id=?',user.id)
      assert.deepEqual([capture.source,capture.medium,capture.campaign,capture.referrer],['newsletter','email','other','community'])
      assert.equal(capture.country,target==='node'?'unknown':'CA')
    } finally {await c.close()}
    console.log('  password signup attributed through browser')
    async function oauth(c, target='/') {
      const first=await c.request.get(origin+'/api/auth/oauth/google'+(target==='/'?'':'?lang=zh&callbackUrl='+encodeURIComponent(target)),{maxRedirects:0})
      assert.equal(first.status(),302)
      const dest=new URL(first.headers().location)
      assert.equal(dest.origin,'https://accounts.google.com')
      assert(!dest.href.includes(sentinel) && !dest.href.includes(channel))
      const done=await c.request.get(origin+'/api/identity/callback/google?'+new URLSearchParams({code:'gate-code',state:dest.searchParams.get('state')}),{maxRedirects:0})
      assert.equal(done.headers().location,target)
    }
    const social=await context(false,store)
    try {await oauth(social,'/zh/billing?checkout=order_12')} finally {await social.close()}
    const [u]=await query('SELECT id FROM users WHERE email=?','social-gate@example.invalid')
    assert.equal((await query('SELECT invited_by FROM referrals WHERE user_id=?',u.id))[0].invited_by,partner.user.id)
    const clean=await context()
    try {
      await (await clean.newPage()).goto(origin+'/docs?ref='+own)
      await oauth(clean)
    } finally {await clean.close()}
    assert.equal((await query('SELECT invited_by FROM referrals WHERE user_id=?',u.id))[0].invited_by,partner.user.id)
    await api('actions/affiliate.channelState',{id:channel,active:false},partner.cookie)
    const again=await context(false,store)
    try {
      const temp=person('race')
      const submit=()=>again.request.post(origin+'/api/auth/register',{headers:{origin},data:temp})
      const both=await Promise.all([submit(),submit()])
      assert.deepEqual(both.map(r=>r.status()).sort(),[200,409])
      const winner=await both.find(r=>r.ok()).json()
      assert.equal((await query('SELECT invited_by FROM referrals WHERE user_id=?',winner.user.id))[0].invited_by,null)
      assert.equal((await query('SELECT COUNT(*) AS n FROM signup_origins WHERE id=?',winner.user.id))[0].n,1)
    } finally {await again.close()}
    await page.goto(origin+'/zh/privacy')
    for(const k of ['measure','referral'])await page.locator('input[name='+k+'][value="0"]').check()
    await page.locator('form[action="/api/acquisition/preferences"] button').click()
    await page.goto(origin+'/docs?ref='+own+'&utm_source=github')
    assert(!(await nojs.cookies()).some(c=>['tenon_invite','tenon_origin'].map(cookieName).includes(c.name)))
    assert.equal((await nojs.request.post(origin+'/api/auth/register',{headers:{origin},data:{...person('optout'),ref:own}})).status(),200)
    assert.equal((await query('SELECT invited_by FROM referrals JOIN users ON users.id=user_id WHERE email=?','optout@example.invalid'))[0].invited_by,null)
    const today=new Date().toISOString().slice(0,10)
    const report=await api('actions/billing.periodReport',{start:today,end:today,zone:'UTC'},admin.cookie)
    assert.equal(report.current.origins.measured,3)
    assert(!JSON.stringify(report.current.origins).includes(sentinel))
    assert.deepEqual(report.current.origins.groups.source,[{label:'newsletter',count:3}])
    assert.deepEqual(outbound,[])
    console.log('PASS',target,'no-JS zh landing → EN password signup, first touch, social new/existing, disable/race, opt-out, minimization and signup report')
  } finally {await nojs.close()}
}
