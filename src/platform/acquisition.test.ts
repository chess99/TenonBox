import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sql } from 'drizzle-orm'
import { choices, edgeCountry, intake, landing, recordPublicEvent } from './acquisition.ts'
import { backup, snapshot, verify, restore } from './backup.ts'
import { fixture, other, origin, person } from './fixtures.ts'
import { enabled } from '../product.ts'

const request=(path:string, cookie='', add:Record<string,string>={})=>new Request(origin+path,{headers:{cookie,...add}})
const join=(h:Headers)=>h.getSetCookie().map(v=>v.split(';')[0]).join('; ')

test('30-day first touch, on by default with opt-out, expiry, tampered proof, account/owner disable, privacy and archive compatibility', {skip:!enabled('affiliate')}, async t=>{
  const {db,register,execute}=await fixture()
  t.after(()=>db.close())
  const partner=await register(), otherPartner=await register(other)
  const code=async(headers:Record<string,string>)=>(await (await execute('state',undefined,headers)).json()).data.referralCode
  const a=await code(partner.headers), b=await code(otherPartner.headers)
  const privateValue='raw-sensitive@example.invalid'
  const url='/zh/docs?ref='+a+'&utm_source=github&utm_medium=email&utm_campaign='+encodeURIComponent(privateValue)+'&utm_term=brand&utm_content=hero&extra=sensitive'
  const when=Date.now(), page=request(url,'',{referer:'https://github.com/private/'+privateValue,'cf-ipcountry':'JP'})
  for (const headers of [{'sec-fetch-dest':'iframe'},{'sec-purpose':'prefetch'}] as Record<string,string>[])
    assert.equal(await landing(request(url,'',headers),async()=>{throw Error('Speculation must not touch storage')},when),undefined)
  const plain=await landing(page,async()=>db,when)
  assert.equal(plain!.redirect!.headers.get('location'),'/zh/docs')
  assert.deepEqual(plain!.headers.getSetCookie().map(v=>v.split('=')[0]),['tenon_invite','tenon_origin'])
  assert.match(plain!.headers.get('set-cookie')!, /HttpOnly; SameSite=Lax; Max-Age=2592000; Secure/)
  assert.deepEqual((await intake(db,request('/',join(plain!.headers)),undefined,when)).ref,a)
  for (const page of ['reset-password','verify-email','forgot-password','settings/profile','admin/users'])
    assert(!await landing(request('/zh/'+page+'?token=t&ref='+a),async()=>db))
  assert(!(await landing(request('/blog?ref=BAD'),async()=>db))!.headers.has('set-cookie'))
  const opts='tenon_choices=11'
  const consented=request(url,opts,{referer:'https://github.com/private/'+privateValue,'cf-ipcountry':'JP'})
  const measured=await landing(consented,async()=>db,when)
  let both=join(measured!.headers)+'; '+opts
  const unpack=async(cookie:string,n=when)=>intake(db,request('/sign-up',cookie),undefined,n)
  assert.deepEqual((await unpack(both)).origin,{source:'github',medium:'email',campaign:'other',term:'brand',content:'hero',referrer:'community',country:'unknown'})
  assert.equal((await intake(db,request('/sign-up',both,{'sec-gpc':'1'}),undefined,when)).origin,undefined)
  assert.equal(edgeCountry(Object.assign(request('/'),{cf:{country:'CN'}})),'unknown')
  assert.equal(edgeCountry(Object.assign(request('/'),{runtime:{cloudflare:{env:{}}},cf:{country:'GB'}})),'GB')
  assert.equal((await unpack(both,when+30*86400000)).ref,undefined)
  assert.equal((await unpack(both,when+30*86400000)).origin,undefined)
  const bad=both.replace('tenon_invite=','tenon_invite=x')
  assert.equal((await unpack(bad)).ref,undefined)
  assert.equal((await unpack(both.replace(opts,'tenon_choices=00'))).ref,undefined)
  assert.equal((await unpack(both.replace(opts,'tenon_choices=00'))).origin,undefined)
  assert.equal(choices(request('/',both)).measure,true)
  assert.equal(choices(request('/')).measure,true)
  assert.equal(choices(request('/','tenon_choices=00')).measure,false)
  assert.equal(choices(request('/','',{'sec-gpc':'1'})).measure,false)
  assert.equal((await landing(request('/?ref='+b,both),async()=>db,when))!.headers.getSetCookie().length,0)
  const buyer={...person,email:'new-conversion@example.invalid'}
  const [x,y]=await Promise.all([execute('auth/register',buyer,{cookie:both}),execute('auth/register',buyer,{cookie:both})])
  assert.deepEqual([x.status,y.status].sort(),[200,409])
  const registered=await (x.ok?x:y).json()
  await execute('auth/login',buyer,{cookie:'tenon_choices=00'})
  let data=await snapshot(db)
  assert.equal(data.referrals.find(r=>r.user_id===registered.user.id)?.invited_by,partner.user.id)
  assert.equal(data.signup_origins.length,1)
  assert(!JSON.stringify(data).includes(privateValue))
  await db.atomic([{query:sql`UPDATE users SET disabled_at=1 WHERE id=${partner.user.id}`,expected:1}])
  const disabled=await execute('auth/register',{...buyer,email:'after-disable@example.invalid'},{cookie:both.replace(opts,'tenon_choices=01')})
  assert.equal(disabled.status,200)
  const uid=(await disabled.json()).user.id
  data=await snapshot(db)
  assert.equal(data.referrals.find(r=>r.user_id===uid)?.invited_by,null)
  assert.equal(data.signup_origins.length,1)
  const password=crypto.randomUUID(), archive=verify(await backup(db,password),password)
  const target=(await fixture()).db, historical=(await fixture()).db
  t.after(async()=>{await target.close();await historical.close()})
  await restore(target,archive,true)
  assert.deepEqual((await snapshot(target)).signup_origins,data.signup_origins)
  await assert.rejects(restore(historical,{...archive,tables:{...archive.tables,signup_origins:[{...archive.tables.signup_origins[0],source:privateValue}]}},true))
  const old=structuredClone(archive)
  delete old.tables.signup_origins
  await assert.rejects(restore(historical,old,true))
  old.tables.schema_migrations=old.tables.schema_migrations.filter(v=>v.id!=='core.v2')
  await assert.rejects(restore(historical,old,true))
  assert.equal((await snapshot(historical)).signup_origins.length,0)
})

test('public counters keep only fixed daily buckets and respect opt-out and GPC', async t=>{
  const {db}=await fixture()
  t.after(()=>db.close())
  const now=Date.UTC(2026,8,1)
  const emit=(payload:object,headers:Record<string,string>={},at=now)=>
    recordPublicEvent(db,new Request(origin+'/api/events',{method:'POST',
      headers:{origin,'content-type':'application/json',...headers},body:JSON.stringify(payload)}),origin,at)
  await assert.rejects(emit({event:'public_docs',page:'private'}),{status:400})
  await assert.rejects(emit({event:'public_docs'},{origin:'https://other.invalid'}),{status:403})
  await assert.rejects(emit({event:'public_docs',value:'x'.repeat(150)}),{status:413})
  for(const headers of [{cookie:'tenon_choices=00'},{'sec-gpc':'1'}] as Record<string,string>[])
    assert.equal((await emit({event:'public_docs'},headers)).status,204)
  const rows=async()=> (await snapshot(db)).app_config.filter(row=>String(row.key).startsWith('acquisition:daily:'))
  assert.deepEqual(await rows(),[])
  await Promise.all([emit({event:'public_docs'}),emit({event:'public_docs'})])
  const [entry]=await rows()
  assert.equal(entry.value_json,'2')
  await emit({event:'public_docs'}, {}, now+35*86400000)
  assert.deepEqual((await rows()).map(row=>row.value_json),['1'])
})
