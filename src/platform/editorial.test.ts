import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtemp, cp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { enabled } from '../product.ts'
import { createApi } from './api.ts'
import { backup, restore, verify } from './backup.ts'
import { fixture, identityTestConfig, origin, other } from './fixtures.ts'
import { sqliteStore } from './local.ts'
import { localFiles } from './media-files.node.ts'

const img=Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgZuP8DwABNAES0taIMwAAAABJRU5ErkJggg==','base64'))
const env={...identityTestConfig,TENON_SANDBOX:'true'}
test('editorial projections, ticket isolation, metadata and separate object restore',{skip:!enabled('content'),timeout:15_000}, async t=>{
  const temp=await mkdtemp(join(tmpdir(),'tenon-media-'))
  const f=await fixture(env), second=await sqliteStore(':memory:')
  t.after(async()=>{await f.db.close();await second.close();await rm(temp,{recursive:true,force:true})})
  const a=await f.register(),b=await f.register(other),c=await f.register({...other,email:'third@example.org'})
  const files=localFiles(join(temp,'source'),'sandbox')
  let handle=createApi(f.db,env,{files})
  const call=(path:string,cookie='',body?:unknown,binary?:Uint8Array<ArrayBuffer>,source=origin)=>handle(new Request(origin+path,{
    method:body!==undefined||binary?'POST':'GET',headers:{cookie,origin:source,'idempotency-key':crypto.randomUUID(),'content-type':binary?'image/png':'application/json'},
    body:binary??(body===undefined?undefined:JSON.stringify(body))}))
  const as=a.headers.cookie,bs=b.headers.cookie,cs=c.headers.cookie
  assert.equal((await call('/api/editorial')).status,401)
  assert.equal((await call('/api/editorial',bs)).status,403)
  const fields={title:'Private mountain',slug:'mountain',category:'Field notes',body:'Before publication'}
  const created=await call('/api/editorial',as,fields);assert.equal(created.status,200)
  const {id,version}=await created.json(),p='/api/editorial/'+id
  assert.equal((await call('/api/posts/mountain')).status,404)
  assert.equal((await call(p,bs)).status,403)
  assert.equal((await call(p+'/images',as,undefined,img,'https://unrelated.invalid')).status,403)
  assert.equal((await call(p+'/images',as,undefined,new Uint8Array(8))).status,415)
  const uploaded=await call(p+'/images',as,undefined,img);assert.equal(uploaded.status,201)
  const file=(await uploaded.json()).id, asset='/api/blog-images/'+file
  assert.equal((await call(asset)).status,404)
  assert.equal((await call(p+'/images/'+file,as)).status,200)
  const body='A field note\n\n![Image]('+asset+')'
  const saved=await (await call(p,as,{...fields,version,cover:file,body})).json()
  assert.equal(saved.head,2)
  assert.equal((await call(p,as,{...fields,version})).status,409)
  const published=await call(p+'/publish',as,{version:saved.version});assert.equal(published.status,200)
  let v=(await published.json()).version
  assert.equal((await (await call('/api/posts/mountain')).json()).cover,file)
  assert.deepEqual(new Uint8Array(await (await call(asset)).arrayBuffer()),img)
  const hidden=await call(p,as,{...fields,title:'Never public',version:v})
  v=(await hidden.json()).version
  assert.equal((await (await call('/api/posts/mountain')).json()).title,fields.title)
  assert.equal((await (await call(p+'?revision=2',as)).json()).body,body)
  assert.equal((await call('/api/actions/post.publish',as,{...fields,id})).status,409)
  assert.equal((await call('/api/actions/post.remove',as,{id})).status,409)
  assert.equal((await call('/api/editorial',as,{...fields,slug:'second',body})).status,409)
  let attachment='', ticketPath=''
  // @module support
  if(enabled('support')){
    const ticket=await f.execute('actions/ticket.open',{subject:'Login help',body:'Private issue'},b.headers)
    assert.equal(ticket.status,200);const tid=(await ticket.json()).id
    ticketPath='/api/tickets/'+tid+'/attachments'
    const result=await call(ticketPath,bs,undefined,img);assert.equal(result.status,201)
    attachment=(await result.json()).id
    assert.equal((await call(ticketPath+'/'+attachment)).status,401)
    assert.equal((await call(ticketPath+'/'+attachment,cs)).status,404)
    assert.equal((await call(ticketPath+'/'+attachment,as)).status,200)
    assert.equal((await call('/api/blog-images/'+attachment)).status,404)
    assert.equal((await call(p+'/images/'+attachment,as)).status,404)
    assert.equal((await call(ticketPath+'/'+file,bs)).status,404)
    assert.equal((await call(p,as,{...fields,version:v,cover:attachment})).status,409)
    assert.equal((await call('/api/actions/ticket.close',bs,{id:tid})).status,200)
    assert.equal((await call(ticketPath,bs,undefined,img)).status,409)
  }
  // @end
  const password='synthetic-local-backup-password'
  const archive=verify(await backup(f.db,password),password)
  assert.equal(archive.tables.post_images.length,1)
  assert.equal(archive.tables.post_revisions.length,3)
  assert(!JSON.stringify(archive.tables).includes(Buffer.from(img).toString('base64')))
  await restore(second,archive,true)
  handle=createApi(second,env,{files:localFiles(join(temp,'target'),'sandbox')})
  assert.equal((await call(asset)).status,503)
  await cp(join(temp,'source/private-media'),join(temp,'target/private-media'),{recursive:true})
  assert.deepEqual(new Uint8Array(await (await call(asset)).arrayBuffer()),img)
  assert.equal((await call(p,as)).status,401)
  // Restore deliberately invalidates sessions. Sign in to the restored database.
  const sign=await call('/api/auth/login','',{email:'owner@example.org',password:'Unique-Password-For-Tests'})
  assert.equal(sign.status,200);const restored=sign.headers.get('set-cookie')!.split(';')[0]
  if(attachment)assert.deepEqual(new Uint8Array(await (await call(ticketPath+'/'+attachment,restored)).arrayBuffer()),img)
  const archived=await call(p+'/archive',restored,{version:v});assert.equal(archived.status,200)
  assert.equal((await call(asset)).status,404)
  assert.equal((await call('/api/posts/mountain')).status,404)
  assert(!(await (await call('/sitemap.xml')).text()).includes('/blog/mountain'))
  assert.equal((await (await call(p+'?revision=2',restored)).json()).body,body)
  assert.equal((await call(p+'/images/'+file,restored)).status,200)
})
