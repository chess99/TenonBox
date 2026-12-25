// Isolated workerd + local D1 and two private local R2 bindings. Never contact a provider.
import assert from 'node:assert/strict'
import {encode as jpeg} from 'jpeg-js'
import {encode as webp} from '@stacksjs/ts-webp'
import { createRequire } from 'node:module'
import { mkdirSync,mkdtempSync,readdirSync,readFileSync,rmSync } from 'node:fs'
import { join,resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { deflateSync, crc32 } from 'node:zlib'
const { Miniflare, convertV4MiniflareOptions }=createRequire(import.meta.resolve('wrangler'))('miniflare')
const server=resolve('.output-worker/server'), config=JSON.parse(readFileSync(join(server,'wrangler.json'),'utf8'))
const modules=[config.main,...readdirSync(server,{recursive:true}).filter(s=>!s.startsWith('.')&&s.endsWith('.mjs')&&s!==config.main)].map(s=>({
  type:'ESModule',path:join(server,s),contents:readFileSync(join(server,s),'utf8')}))
const tmp=resolve('.data');mkdirSync(tmp,{recursive:true})
const dir=mkdtempSync(join(tmp,'media-worker-')),origin='http://localhost'
// A legitimate uncompressed 1400 x 1450 RGBA PNG exceeds the ordinary JSON boundary.
function chunk(type, value) {
  const data=Buffer.concat([Buffer.from(type),value]), head=Buffer.alloc(4), foot=Buffer.alloc(4)
  head.writeUInt32BE(value.length); foot.writeUInt32BE(crc32(data))
  return Buffer.concat([head,data,foot])
}
const ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(1400,0);ihdr.writeUInt32BE(1450,4);ihdr[8]=8;ihdr[9]=6
const png=Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',ihdr),
  chunk('IDAT',deflateSync(Buffer.alloc(5601*1450),{level:0})),chunk('IEND',Buffer.alloc(0))])
assert(png.length>7.5*1024*1024 && png.length<=8*1024*1024)
const external=[]
const mf=new Miniflare(convertV4MiniflareOptions({modulesRoot:server,modules,host:'127.0.0.1',cf:false,
  compatibilityDate:config.compatibility_date,compatibilityFlags:config.compatibility_flags,
  bindings:{TENON_SANDBOX:'true',APP_URL:origin,BETTER_AUTH_SECRET:crypto.randomUUID()+crypto.randomUUID()},d1Databases:{DB:'media'},r2Buckets:['JOURNAL_FILES','TICKET_FILES'],
  resourcePersistencePath:dir,outboundService:req=>{external.push(req.url);return new Response(null,{status:503})}}))
try{
  async function call(path,cookie='',data,payload,mime='image/png'){
    return mf.dispatchFetch(origin+path,{method:data||payload?'POST':'GET',headers:{Origin:origin,Cookie:cookie,
      'Content-Type':payload?mime:'application/json','Idempotency-Key':randomUUID()},body:payload??(data&&JSON.stringify(data))})
  }
  const reg=async(email)=>{const r=await call('/api/auth/register','',{email,name:'Editor',password:'local-fixture-value-2026!'})
    assert.equal(r.status,200,await r.text());return r.headers.get('set-cookie').split(';')[0]}
  const json=async(r,code=200)=>{const body=await r.json();assert.equal(r.status,code,JSON.stringify(body));return body}
  const admin=await reg('operator@example.invalid'),member=await reg('member@example.invalid'),stranger=await reg('stranger@example.invalid')
  assert.equal((await call('/api/editorial',admin,{body:'x'.repeat(256*1024)})).status,413)
  const draft={slug:'summit',title:'Summit',body:'Field notes'}
  const first=await json(await call('/api/editorial',admin,draft)),desk='/api/editorial/'+first.id
  const pic=await json(await call(desk+'/images',admin,null,png),201),url='/api/blog-images/'+pic.id
  assert.equal((await call(url)).status,404)
  const updated=await json(await call(desk,admin,{...draft,version:first.version,body:'![Summit]('+url+')',cover:pic.id}))
  const pub=await json(await call(desk+'/publish',admin,{version:updated.version}))
  assert.deepEqual(Buffer.from(await (await call(url)).arrayBuffer()),png)
  const {id}=await json(await call('/api/actions/ticket.open',member,{subject:'Screenshot',body:'View attachment'}))
  const route='/api/tickets/'+id+'/attachments',file=await json(await call(route,member,null,png),201)
  assert.deepEqual(Buffer.from(await (await call(route+'/'+file.id,member)).arrayBuffer()),png)
  assert.equal((await call(route+'/'+file.id,stranger)).status,404)
  assert.equal((await call('/api/blog-images/'+file.id)).status,404)
  assert.equal((await call(route+'/'+pic.id,admin)).status,404)
  const blogBucket=await mf.getR2Bucket('JOURNAL_FILES'),ticketBucket=await mf.getR2Bucket('TICKET_FILES')
  assert.deepEqual((await blogBucket.list()).objects.map(v=>v.key),['sandbox/journal/'+pic.id])
  assert.deepEqual((await ticketBucket.list()).objects.map(v=>v.key),['sandbox/tickets/'+file.id])
  const pixel={width:1,height:1,data:Buffer.from([80,100,200,255])}
  for(const [mime,input] of [['image/jpeg',jpeg(pixel).data],['image/webp',webp(pixel)]]) {
    const upload=await json(await call('/api/account/avatar',member,null,input,mime),201)
    const image='/api/account/avatar/'+upload.id
    const stored=await call(image,member);assert.equal(stored.status,200);assert.equal(stored.headers.get('content-type'),mime)
    assert.equal((await call(image,stranger)).status,404)
  }
  assert.equal((await ticketBucket.list({prefix:'sandbox/avatars/'})).objects.length,1)
  assert.equal((await call('/api/account/avatar',member,null,Buffer.alloc(8*1024*1024+1))).status,413)
  await json(await call(desk+'/archive',admin,{version:pub.version}))
  assert.equal((await call(url)).status,404)
  assert.equal((await call('/api/posts/summit')).status,404)
  assert.equal((await call(desk+'/images/'+pic.id,admin)).status,200)
  assert.deepEqual(external,[])
  console.log('workerd / D1 / 2 local R2 buckets: draft, publish, public revocation, private attachment scopes and byte checks passed')
}finally{await mf.dispose();rmSync(dir,{recursive:true,force:true})}
