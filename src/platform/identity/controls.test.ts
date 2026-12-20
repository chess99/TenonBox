import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fixtureDb, origin, person, other } from '../fixtures.ts'
import { sqliteStore } from '../local.ts'
import { sql } from 'drizzle-orm'
import {backup, restore, verify} from '../backup.ts'

test('邀请不可替代现账号登录；一次使用及撤销；管理员改密仅触达目标账户', async () => {
  const db=await sqliteStore(':memory:','sandbox')
  try {
    const env={TENON_SANDBOX:'true'}
    const open=fixtureDb(db,env), owner=await open.register(), actor=owner.headers
    const confirm=new URL(owner.previewUrl,origin).searchParams.get('token')
    assert.equal((await open.execute('auth/verify',{token:confirm},actor)).status,200)
    const gated=fixtureDb(db,{...env,TENON_REGISTRATION:'invite'}), request=gated.execute
    assert.equal((await request('state')).status,200)
    assert.equal((await (await request('state')).json()).registration,'invite')
    assert.equal((await request('auth/register',other)).status,403)
    assert.equal((await request('auth/login',person)).status,200)
    const issue=async()=>{
      const r=await request('auth/admin/invitations',{days:2},actor)
      assert.equal(r.status,200,await r.clone().text())
      return r.json() as Promise<{id:string;invite:string}>
    }
    const unused=await issue()
    assert.equal((await request('auth/admin/invitations/revoke',{id:unused.id},actor)).status,200)
    assert.equal((await request('auth/invitation',{invite:unused.invite})).status,403)
    const code=await issue()
    const prepared=await request('auth/invitation',{invite:code.invite})
    assert.equal(prepared.status,200,await prepared.clone().text())
    const inviteCookie=prepared.headers.getSetCookie()[0].split(';')[0]
    const a=await request('auth/register',other,{cookie:inviteCookie})
    assert.equal(a.status,200,await a.clone().text())
    const uid=(await a.json() as {user:{id:string}}).user.id
    const member=a.headers.getSetCookie().find(v=>v.includes('better-auth.session_token='))!.split(';')[0]
    assert.equal((await request('auth/register',{...other,email:'next@example.org',invite:code.invite})).status,403)
    assert.equal((await request('auth/admin/invitations',{days:1},{cookie:member})).status,403)
    const listing=await (await request('admin/invitations',undefined,actor)).json() as {items:{id:string;usedAt?:number}[],total:number}
    assert.equal(listing.total,2);assert.ok(listing.items.find(x=>x.id===code.id)?.usedAt)
    assert.ok(!JSON.stringify(listing).includes(code.invite))
    const data={userId:uid,password:person.password,newPassword:'New-local-member-password-72!'}
    assert.equal((await request('auth/admin/password',{...data,password:'wrong'},actor)).status,401)
    assert.equal((await request('auth/admin/password',data,actor)).status,200)
    assert.equal((await (await request('state',undefined,{cookie:member})).json()).user,null)
    assert.equal((await request('auth/login',other)).status,401)
    assert.equal((await request('auth/login',{...other,password:data.newPassword})).status,200)
    assert.equal((await (await request('state',undefined,actor)).json()).user.id,owner.user.id)
    assert.equal((await request('auth/admin/password',{...data,userId:owner.user.id},actor)).status,403)
    const later=await issue(), key=crypto.randomUUID()
    const snapshot=verify(await backup(db,key),key)
    assert.deepEqual(snapshot.tables.verification_codes,[])
    const copy=await sqliteStore(':memory:','sandbox')
    try {
      await restore(copy,snapshot,true)
      const [restored]=await copy.unit(tx=>tx.rows(sql`SELECT revoked_at,used_at FROM identity_invitations WHERE id=${later.id}`))
      assert(restored?.revoked_at);assert.equal(restored.used_at,null)
    } finally {await copy.close()}
    assert.equal(Number((await db.unit(tx=>tx.rows(sql`SELECT COUNT(*) AS n FROM users`)))[0].n),2)
  } finally {await db.close()}
})

test('账户改名在同一事务同步身份表，重放请求不覆盖后续改名', async t => {
  const db=await sqliteStore(':memory:','sandbox'); t.after(()=>db.close())
  const {execute,register}=fixtureDb(db,{TENON_SANDBOX:'true'}), {user,headers}=await register()
  const rename=(name:string,key:string)=>execute('actions/account.update',{name},{...headers,'idempotency-key':key})
  assert.equal((await rename('First','rename-1')).status,200)
  assert.equal((await rename('Last','rename-2')).status,200)
  assert.equal((await rename('First','rename-1')).status,200)
  assert.equal((await rename('Wrong','rename-1')).status,409)
  const rows=await db.unit(tx=>tx.rows(sql`SELECT u.name,i.name AS identity_name FROM users u JOIN identity_users i ON i.id=u.id WHERE u.id=${user.id}`))
  assert.deepEqual({...rows[0]},{name:'Last',identity_name:'Last'})
  const state=await (await execute('state',undefined,headers)).json()
  assert.equal(state.user.name,'Last');assert.deepEqual(state.account,{hasPassword:true,providers:[]})
})
