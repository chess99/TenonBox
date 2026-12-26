import { sqliteStore } from '../src/platform/local.ts'
import { bootstrapD1 } from '../src/platform/db/bootstrap.ts'
// Run after npm run build and npm run build:worker. All outbound traffic is intercepted.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, readdirSync, readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { setTimeout as pause } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
const site = 'https://shop.example.invalid', hook = 'https://events.example.invalid/receive'
const cfg = { BETTER_AUTH_SECRET:crypto.randomUUID()+crypto.randomUUID(), APP_URL:site, TENON_SANDBOX:'false', NOTIFY_WEBHOOK_URL:hook, NOTIFY_SECRET:'synthetic-outbox-test' }
const dir = mkdtempSync(join(tmpdir(),'tenon-outbox-'))
const payload = { name:'Example', email:'outbox@example.invalid', password:crypto.randomUUID() }
const post = { method:'POST', headers:{ origin:site, 'content-type':'application/json' }, body:JSON.stringify(payload), signal:AbortSignal.timeout(30_000) }
async function until(work, timeout=10_000) {
  const stop=Date.now()+timeout
  while(Date.now()<stop) { const result=await work(); if(result) return result; await pause(50) }
  throw Error('Timed out waiting for local outbox evidence')
}

async function nodeTest() {
  const probe=createServer(); probe.listen(0,'127.0.0.1'); await once(probe,'listening')
  const port=probe.address().port; await new Promise(resolve=>probe.close(resolve))
  const url='http://127.0.0.1:'+port
  const preload=join(dir,'intercept.mjs'), log=join(dir,'accepted.jsonl'), release=join(dir,'allow-ack')
  writeFileSync(preload,`import {appendFileSync,existsSync} from 'node:fs';import {setTimeout as delay} from 'node:timers/promises';
  globalThis.fetch=async(url,opts)=>{
    if(String(url)!==${JSON.stringify(hook)})throw Error('Blocked non-fixture egress');
    appendFileSync(${JSON.stringify(log)},opts.body+'\\n');
    while(!existsSync(${JSON.stringify(release)}))await delay(20);
    return new Response(null,{status:204});
  }`)
  let child, sqlite
  const start=async()=>{
    await (await sqliteStore(dir,'production','migrate')).close()
    child=spawn(process.execPath,['--import',pathToFileURL(preload).href,'.output/server/index.mjs'],{
      env:{...cfg, PATH:process.env.PATH, SystemRoot:process.env.SystemRoot, TENON_DATA_DIR:dir, PORT:String(port), HOST:'127.0.0.1'},
      stdio:['ignore','ignore','pipe'], windowsHide:true })
    let errors=''; child.stderr.on('data',v=>{errors+=v})
    await until(async()=>{ if(child.exitCode!==null) throw Error('Node startup: '+errors)
      try{return (await fetch(url+'/api/state')).ok}catch{return false} })
  }
  const stop=async()=>{ if(child && child.exitCode===null && !child.signalCode){ const gone=once(child,'exit'); child.kill('SIGKILL'); await gone } }
  const bodies=()=>existsSync(log)?readFileSync(log,'utf8').trim().split('\n').map(s=>JSON.parse(s)):[]
  try {
    await start()
    const reply=await fetch(url+'/api/auth/register',post); assert.equal(reply.status,200)
    await until(()=>bodies().length===1,4000)
    sqlite=new DatabaseSync(join(dir,'tenon.sqlite'))
    const row=()=>sqlite.prepare('SELECT id,status,lease,attempts,next_at FROM outbox_deliveries').get()
    const claimed=row()
    assert.equal(claimed.status,'pending'); assert.ok(claimed.lease); assert.equal(claimed.attempts,0)
    assert.equal(bodies()[0].aggregateId,(await reply.json()).user.id)
    await stop() // Receiver already has the body; the sender cannot commit the acknowledgement.
    sqlite.prepare('UPDATE outbox_deliveries SET next_at=0 WHERE id=?').run(claimed.id)
    writeFileSync(release,''); await start()
    await until(()=>row().status==='sent',23_000)
    assert.equal(row().id,claimed.id); assert.equal(row().attempts,1)
    assert.deepEqual(bodies(),[bodies()[0],bodies()[0]])
    console.log('PASS Node: HTTP commit while receiver blocked; actual process termination; timer reclaimed identical event after restart')
  } finally { await stop(); sqlite?.close() }
}
async function workerTest() {
  const { Miniflare,convertV4MiniflareOptions }=createRequire(import.meta.resolve('wrangler'))('miniflare')
  const root=resolve('.output-worker/server')
  const config=JSON.parse(readFileSync(join(root,'wrangler.json'),'utf8'))
  const probe={type:'ESModule',path:join(root,'outbox-test-entry.mjs'),contents:
    `import app from './${config.main}'; export default {async fetch(r,env,ctx){
       let count=0; const lifetime={waitUntil(p){count++;ctx.waitUntil(p)}};
       const res=await app.fetch(r,env,lifetime);const copy=new Response(res.body,res);
       copy.headers.set('x-test-wait-until',String(count));return copy;
     }}`}
  const output=readdirSync(root,{recursive:true}).filter(f=>f.endsWith('.mjs')).map(file=>({
    type:'ESModule',path:join(root,file),contents:readFileSync(join(root,file),'utf8') }))
  const gate=Promise.withResolvers(), bodies=[], unexpected=[]
  const mf=new Miniflare(convertV4MiniflareOptions({
    modulesRoot:root,modules:[probe,...output],compatibilityDate:config.compatibility_date,compatibilityFlags:config.compatibility_flags,
    cf:false,host:'127.0.0.1',d1Databases:{DB:'outbox'},resourcePersistencePath:join(dir,'workerd'),bindings:cfg,
    async outboundService(req) {
      if(req.url!==hook){unexpected.push(req.url);return Response.error()}
      bodies.push(await req.json());await gate.promise;return new Response(null,{status:204})
    },
  }))
  try {
    await mf.ready
    await bootstrapD1(await mf.getD1Database('DB'), 'production')
    const state=await mf.dispatchFetch(site+'/api/state')
    assert.equal(state.status,200)
    const response=await mf.dispatchFetch(site+'/api/auth/register',{...post,signal:AbortSignal.timeout(10_000)})
    assert.equal(response.status,200);const user=(await response.json()).user
    assert.ok(Number(response.headers.get('x-test-wait-until'))>Number(state.headers.get('x-test-wait-until')),'Must register a real request-lifetime task after commit')
    await until(()=>bodies.length===1,4000)
    const db=await mf.getD1Database('DB')
    const row=()=>db.prepare('SELECT status,lease,attempts FROM outbox_deliveries').first()
    assert.ok((await row()).lease,'Response completed before receiver acknowledged')
    assert.equal(bodies[0].aggregateId,user.id);gate.resolve()
    await until(async()=>(await row()).status==='sent')
    assert.equal((await row()).attempts,1);assert.deepEqual(unexpected,[])
    console.log('PASS workerd + D1: built Nitro API registered real waitUntil, returned before acknowledgement, and finalized the committed row')
  } finally { gate.resolve(); await mf.dispose() }
}
try {
  if(process.argv[2]!=='worker') await nodeTest()
  if(process.argv[2]!=='node') await workerTest()
} finally { rmSync(dir,{recursive:true,force:true}) }
