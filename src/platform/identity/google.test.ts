import {sql} from 'drizzle-orm'
import assert from 'node:assert/strict'
import { googleFixture } from '../../../tests/google-identity.ts'
import { test } from 'node:test'
import { fixture, identityTestConfig, origin, person } from '../fixtures.ts'

test('Google One Tap 仅显式启用，绑定浏览器一次性挑战，官方插件验证模拟签名和受众', async t=>{
  const client='test-local-client', google=googleFixture(client,person.email)
  const {db,execute}=await fixture({...identityTestConfig,APP_URL:origin,GOOGLE_CLIENT_ID:client,GOOGLE_CLIENT_SECRET:'private-test-only',GOOGLE_ONE_TAP:'true'})
  t.after(()=>db.close())
  const targets:string[]=[]
  t.mock.method(globalThis,'fetch',async (url:RequestInfo | URL,init?:RequestInit)=>{
    const r=new Request(url,init); targets.push(r.url)
    assert.equal(r.url,'https://www.googleapis.com/oauth2/v3/certs')
    return Response.json({keys:[google.key]})
  })
  const s=await (await execute('state')).json()
  assert.equal(s.googleOneTapClient,client)
  const start=await execute('auth/one-tap/challenge',{})
  assert.equal(start.status,200)
  const cookie=start.headers.getSetCookie()[0].split(';')[0], {nonce}=await start.json()
  const idToken=google.issue(nonce)
  assert.equal((await execute('auth/one-tap',{idToken})).status,401)
  const r=await execute('auth/one-tap',{idToken},{cookie})
  assert.equal(r.status,200,await r.clone().text())
  const body=await r.json()
  assert.equal(body.user.email,person.email);assert.equal(body.user.verified,true)
  assert.equal(body.token,undefined);assert.equal(body.user.idToken,undefined)
  assert.ok(r.headers.getSetCookie().some(h=>h.includes('better-auth.session_token=')))
  assert.equal((await execute('auth/one-tap',{idToken},{cookie})).status,401)
  assert.ok(targets.length>0)
  const [stored]=await db.unit(t=>t.rows(sql`SELECT access_token,refresh_token,id_token FROM identity_accounts WHERE provider_id='google'`))
  assert.ok(stored && Object.values(stored).every(x=>x===null))
})
