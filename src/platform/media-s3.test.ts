import {sql} from 'drizzle-orm'
import type { D1Database } from '@cloudflare/workers-types'
import { BatchConflict, openD1, sqliteQuery } from './db/runtime.ts'
import { enabled } from '../product.ts'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { encode as jpeg } from 'jpeg-js'
import { encode as webp } from '@stacksjs/ts-webp'
import { configuredFiles } from './media-s3.ts'
import { imageMime,readImage,imageLimit } from './media-files.ts'
import { createApi } from './api.ts'
import { fixture,fixtureDb,identityTestConfig,other,origin } from './fixtures.ts'
import { localFiles } from './media-files.node.ts'
import { mkdtemp,rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
const pixels={width:2,height:2,data:Buffer.from([255,0,0,255,0,255,0,255,0,0,255,255,0,0,0,255])}
const jpg=Uint8Array.from(jpeg(pixels).data), wp=Uint8Array.from(webp(pixels))
const normalized=(type:string,bytes:Uint8Array<ArrayBuffer>)=>readImage(new Request('https://local.invalid/',{method:'POST',headers:{'Content-Type':type},body:bytes}))
test('JPEG 与 WebP 只清理元数据，保留静态原格式，拒绝截断、动画与超限尺寸',async()=>{
  for(const [type,data] of [['image/jpeg',jpg],['image/webp',wp]] as const){
    const encoded=await normalized(type,data)
    assert.equal(imageMime(encoded),type)
    assert.deepEqual(await normalized(type,encoded),encoded)
    await assert.rejects(normalized(type,data.slice(0,-5)))
  }
  const exif = Buffer.from('Exif\\0\\0private GPS')
  const app1 = Uint8Array.from(Buffer.concat([jpg.subarray(0,2),Buffer.from([255,225,0,exif.length+2]),exif,jpg.subarray(2)]))
  assert.deepEqual(await normalized('image/jpeg',app1),await normalized('image/jpeg',jpg))
  const large = jpg.slice(), at = Buffer.from(large).indexOf(Buffer.from([255,192]))
  large[at+5] = 0xff
  await assert.rejects(normalized('image/jpeg',large))
  const webpX = Buffer.concat([wp.subarray(0,12),Buffer.from('VP8X'),Buffer.from([10,0,0,0,8,0,0,0,1,0,0,1,0,0]),
    wp.subarray(12),Buffer.from('EXIF'),Buffer.from([4,0,0,0]),Buffer.from('test')])
  webpX.writeUInt32LE(webpX.length-8,4)
  const clean=await normalized('image/webp',Uint8Array.from(webpX))
  assert.equal(clean.length,webpX.length-12)
  assert.equal(clean[20],0)
  assert.deepEqual(await normalized('image/webp',clean),clean)
  webpX[20] |= 2
  await assert.rejects(normalized('image/webp',Uint8Array.from(webpX)))
  await assert.rejects(normalized('image/svg+xml',new TextEncoder().encode('<svg/>')))
  await assert.rejects(normalized('image/jpeg',wp))
  await assert.rejects(normalized('image/png',new Uint8Array(imageLimit+1)))
})
test('S3 signs only private per-environment keys and checks object results',async t=>{
  const env={MEDIA_S3_ENDPOINT:'https://store.invalid',MEDIA_S3_REGION:'us-east-1',MEDIA_S3_ACCESS_KEY_ID:'fixture',MEDIA_S3_SECRET_ACCESS_KEY:'fixture',
    MEDIA_S3_PUBLIC_BUCKET:'articles',MEDIA_S3_PRIVATE_BUCKET:'support'}
  const files=configuredFiles(env,'sandbox',{}),id=crypto.randomUUID(),called:string[]=[]
  const record=new Map<string,ArrayBuffer>()
  t.mock.method(globalThis,'fetch',async(req:Request,opts:RequestInit)=>{
    called.push(req.method+' '+req.url);assert.equal(opts.redirect,'error');assert.match(req.headers.get('Authorization')!,/^AWS4-HMAC-SHA256 /)
    if(req.method==='DELETE'){record.delete(req.url);return new Response(null,{status:204})}
    if(req.method==='PUT'){assert.equal(req.headers.get('If-None-Match'),'*');record.set(req.url,await req.arrayBuffer());return new Response(null,{status:200})}
    return record.has(req.url)?new Response(record.get(req.url)):new Response(null,{status:404})
  })
  for(const store of [files.blog!,files.tickets!,files.avatars!]){assert.equal(await store.get(id),null);await store.put(id,jpg);assert.deepEqual(new Uint8Array((await store.get(id))!),jpg)
    await store.delete(id);assert.equal(await store.get(id),null)}
  assert(called.some(x=>x.includes('/articles/sandbox/journal/'))&&called.some(x=>x.includes('/support/sandbox/tickets/'))&&called.some(x=>x.includes('/support/sandbox/avatars/')))
  assert.throws(()=>configuredFiles({...env,MEDIA_S3_PRIVATE_BUCKET:'articles'},'sandbox',{}))
  await assert.rejects(files.tickets!.get('../x'))
})
test('avatar is browser-owned; replacing invalidates the prior URL and restores signed-in state',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'tenon-avatar-')),env={...identityTestConfig,TENON_SANDBOX:'true'}
  const f=await fixture(env);t.after(async()=>{await f.db.close();await rm(dir,{recursive:true,force:true})})
  const a=await f.register(),b=await f.register(other),h=createApi(f.db,env,{files:localFiles(dir,'sandbox')})
  const base='/api/account/avatar',call=(path:string,cookie:string,data?:Uint8Array<ArrayBuffer>,from=origin)=>h(new Request(origin+path,{method:data?'POST':'GET',headers:{cookie,origin:from,'Content-Type':'image/jpeg'},body:data}))
  assert.equal((await call(base,a.headers.cookie,jpg,'https://other.invalid')).status,403)
  const first=await call(base,a.headers.cookie,jpg);assert.equal(first.status,201)
  const id=(await first.json()).id
  assert.equal((await (await call('/api/state',a.headers.cookie)).json()).user.avatarId,id)
  const own=await call(base+'/'+id,a.headers.cookie);assert.equal(own.status,200);assert.equal(own.headers.get('Content-Type'),'image/jpeg')
  assert.equal((await call(base+'/'+id,b.headers.cookie)).status,404);assert.equal((await call(base+'/'+id,'')).status,401)
  assert.equal((await call(base,a.headers.cookie,jpg)).status,201)
  assert.equal((await call(base+'/'+id,a.headers.cookie)).status,404)
  assert.equal(await localFiles(dir,'sandbox').avatars!.get(id),null)
})


test('JPEG 保留旋转与镜像方向，清除其他 EXIF 字段和尾随信息，异常偏移不能越界', async () => {
  const plain = await normalized('image/jpeg', jpg)
  async function convert(little: boolean, value: number, offset = 8) {
    const exif = Buffer.alloc(80, 0)
    exif.write('Exif\0\0')
    const tiff = new DataView(exif.buffer, exif.byteOffset + 6, exif.length - 6)
    tiff.setUint16(0, little ? 0x4949 : 0x4d4d)
    tiff.setUint16(2, 42, little)
    tiff.setUint32(4, offset, little)
    tiff.setUint16(8, 2, little)
    tiff.setUint16(10, 0x0112, little)
    tiff.setUint16(12, 3, little)
    tiff.setUint32(14, 1, little)
    tiff.setUint16(18, value, little)
    tiff.setUint16(20, 0xabcd, little)
    tiff.setUint16(22, 0x8825, little)
    tiff.setUint16(24, 4, little)
    tiff.setUint32(26, 1, little)
    tiff.setUint32(30, 40, little)
    exif.write('private GPS and serial number', 46)
    return normalized('image/jpeg', Uint8Array.from(Buffer.concat([
      jpg.subarray(0,2),Buffer.from([255,225,0,exif.length+2]),exif,jpg.subarray(2),
    ])))
  }
  for (const little of [true, false]) {
    for (const value of [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]) {
      const result = await convert(little, value)
      if (value < 2 || value > 8) assert.deepEqual(result, plain)
      else {
        const header = Buffer.from('ffe100224578696600004d4d002a0000000800010112000300000001000' + value + '000000000000', 'hex')
        assert.deepEqual(Buffer.from(result), Buffer.concat([plain.subarray(0,2),header,plain.subarray(2)]))
        assert.deepEqual(await normalized('image/jpeg',result),result)
      }
    }
    assert.deepEqual(await convert(little,6,0xfffffff0),plain)
  }
})

test('D1 上传只保护相关记录，确认回滚可回收文件，提交回包丢失保留引用', async t => {
  const {getPlatformProxy} = await import('wrangler')
  const proxy = await getPlatformProxy<{DB:D1Database}>({ persist:false, remoteBindings:false, envFiles:[] })
  t.after(() => proxy.dispose())
  const db = await openD1(proxy.env.DB, 'sandbox')
  const env = {...identityTestConfig,TENON_SANDBOX:'true'}
  const fixture = fixtureDb(db,env)
  const admin = await fixture.register(), member = await fixture.register(other)
  const objects = new Map<string,ArrayBuffer>()
  const store = {
    async put(id:string, data:Uint8Array<ArrayBuffer>) {objects.set(id,data.slice().buffer)},
    async get(id:string) {return objects.get(id) ?? null},
    async delete(id:string) {objects.delete(id)},
  }
  type Scenario = 'normal' | 'lost' | 'revoked' | 'close'
  let scenario: Scenario = 'normal'
  const batches: string[][] = []
  const api = createApi({...db, async atomic(writes) {
    const queries = writes.map(write => sqliteQuery(write.query).sql)
    batches.push(queries)
    const linksAvatar = queries.some(query => query.includes('UPDATE users SET avatar_id'))
    if (scenario === 'revoked' && linksAvatar) {
      await db.atomic([{query:sql`DELETE FROM identity_sessions WHERE user_id=${member.user.id}`, expected:1}])
      throw new BatchConflict()
    }
    if (scenario === 'close' && queries.some(query => query.includes('INSERT INTO ticket_files'))) {
      const [item] = await db.rows(sql`SELECT id FROM tickets WHERE user_id=${member.user.id}`)
      assert.equal((await fixture.execute('actions/ticket.close',{id:item.id},member.headers)).status,200)
    }
    await db.atomic(writes)
    if (scenario === 'lost' && linksAvatar) throw Error('Simulated lost response')
  }}, env, {files:{avatars:store,tickets:store,blog:store}})
  const upload = async (path:string,cookie:string) => {
    batches.length=0
    return api(new Request(origin+path,{method:'POST',headers:{cookie,origin,'Content-Type':'image/jpeg'},body:jpg}))
  }
  const avatar = '/api/account/avatar'
  const first = await (await upload(avatar,admin.headers.cookie)).json()
  assert.ok(objects.has(first.id))
  const avatarBatch = batches.find(group => group.some(query => query.includes('UPDATE users SET avatar_id')))!
  assert.equal(avatarBatch.filter(query=>query.startsWith('UPDATE workspaces')).length,1)
  assert(!avatarBatch.some(query=>query.includes('tenon_meta')))
  if (enabled('content')) {
    const doc = await api(new Request(origin+'/api/editorial',{method:'POST',headers:{cookie:admin.headers.cookie,origin,
      'Content-Type':'application/json'},body:JSON.stringify({title:'Draft',slug:'draft',body:'Test'})}))
    assert.equal(doc.status,200)
    const draft = await doc.json()
    const saveBatch = batches.find(group => group.some(query => query.includes('INSERT INTO post_works')))!
    assert(!saveBatch.some(query=>query.includes('workspace_revision')))
    const image = await upload('/api/editorial/'+draft.id+'/images',admin.headers.cookie)
    assert.equal(image.status,201)
    assert(!batches.flat().some(query=>query.includes('workspace_revision')))
  }
  if (enabled('support')) {
    const ticket = await (await fixture.execute('actions/ticket.open',{subject:'Files',body:'Test'},member.headers)).json()
    const before = Array.from(objects.keys())
    scenario = 'close'
    const response = await upload('/api/tickets/'+ticket.id+'/attachments',admin.headers.cookie)
    assert.equal(response.status,409)
    assert.deepEqual(Array.from(objects.keys()),before)
    const attempt = batches.find(group=>group.some(query=>query.includes('INSERT INTO ticket_files')))!
    assert.equal(attempt.filter(query=>query.startsWith('UPDATE workspaces')).length,2)
    assert(!attempt.some(query=>query.includes('tenon_meta')))
    assert.equal((await db.rows(sql`SELECT id FROM ticket_files`)).length,0)
  }
  scenario='revoked'
  const before = Array.from(objects.keys())
  assert.equal((await upload(avatar,member.headers.cookie)).status,401)
  assert.deepEqual(Array.from(objects.keys()),before)
  scenario='lost'
  const log = t.mock.method(console,'error',()=>{})
  assert.equal((await upload(avatar,admin.headers.cookie)).status,500)
  log.mock.restore()
  const [account] = await db.rows(sql`SELECT avatar_id FROM users WHERE id=${admin.user.id}`)
  assert.notEqual(account.avatar_id,first.id)
  assert.ok(objects.has(String(account.avatar_id)))
  const recovered=await api(new Request(origin+avatar+'/'+account.avatar_id,{headers:admin.headers}))
  assert.equal(recovered.status,200)
})
