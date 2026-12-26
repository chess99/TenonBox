// Run after building the chosen Nitro target. No external network, account, or real model.
import assert from 'node:assert/strict'
import { sqliteStore } from '../src/platform/local.ts'
import { bootstrapD1 } from '../src/platform/db/bootstrap.ts'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { resolve,join,dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { setTimeout as delay } from 'node:timers/promises'

const [target,entry]=process.argv.slice(2)
assert(['node','d1'].includes(target),'node tests/chat-runtimes.mjs node|d1 [built entry or Worker server directory]')
const site='https://chat.example.invalid', provider='https://model.example.invalid/v1/chat/completions'
await mkdir('.data',{recursive:true})
const dir=await mkdtemp(resolve('.data','stream-'+target+'-')), bindings={BETTER_AUTH_SECRET:randomUUID()+randomUUID(),APP_URL:site,OPENAI_API_KEY:'fixture-only',OPENAI_BASE_URL:'https://model.example.invalid/v1',OPENAI_CHAT_MODELS:'small,large',TENON_SANDBOX:'false'}
const e=new TextEncoder(), packet=value=>e.encode('data: '+(typeof value==='string'?value:JSON.stringify(value))+'\n\n')
const delta=text=>({choices:[{index:0,delta:{content:text},finish_reason:null}]})
let posts=0, release, mf, child, closed, cookie='', actual, unexpected=[], fixtureErrors=[]
async function fixture(req) {
  if(req.method!=='POST'||req.url!==provider) {unexpected.push(req.method+' '+req.url);return new Response(null,{status:404})}
  const body=await req.json()
  assert.equal(body.stream,true);assert.equal(body.model,'large');assert.equal(req.headers.get('authorization'),'Bearer fixture-only')
  posts++
  const wait=new Promise(r=>{release=r})
  return new Response(new ReadableStream({async start(c){c.enqueue(packet(delta('第一段')));await wait
    try{c.enqueue(packet(delta('**第二段**')));c.enqueue(packet({choices:[{finish_reason:'stop',delta:{}}]}));c.enqueue(packet('[DONE]'));c.close()}catch{}
  }}),{headers:{'content-type':'text/event-stream'}})
}
async function listen(server){server.listen(0,'127.0.0.1');await once(server,'listening');return 'http://127.0.0.1:'+server.address().port}
const upstream=createServer(async(req,res)=>{
  try {const pieces=[];for await(const p of req)pieces.push(p)
    const source=await fixture(new Request(provider,{method:req.method,headers:req.headers,body:Buffer.concat(pieces)}))
    res.writeHead(source.status,Object.fromEntries(source.headers));for await(const chunk of source.body)res.write(chunk);res.end()
  }catch(error){fixtureErrors.push(error?.code ?? error?.name ?? 'Unknown');res.destroy()}
})
const local=await listen(upstream)
async function open(){
  if(target==='d1'){
    const server=resolve(entry ?? '.output-worker/server'),cfg=JSON.parse(await readFile(join(server,'wrangler.json'),'utf8'))
    const modules=await Promise.all([cfg.main,...(await readdir(server,{recursive:true})).filter(n=>n!==cfg.main&&n.endsWith('.mjs'))].map(async file=>({type:'ESModule',path:join(server,file),contents:await readFile(join(server,file),'utf8')})))
    const {Miniflare,convertV4MiniflareOptions}=await import('miniflare')
    mf=new Miniflare(convertV4MiniflareOptions({modulesRoot:server,modules,compatibilityDate:cfg.compatibility_date,compatibilityFlags:cfg.compatibility_flags,bindings,
      cf:false,host:'127.0.0.1',d1Databases:{DB:'fixture-chat'},resourcePersistencePath:dir,outboundService:fixture}))
    await mf.ready
    await bootstrapD1(await mf.getD1Database('DB'), 'production')
    return
  }
  const sock=createServer();actual=await listen(sock);await new Promise(r=>sock.close(r))
  const port=new URL(actual).port,f=Object.entries(process.env).filter(([k])=>['path','systemroot','windir','temp','tmp','tmpdir','userprofile','localappdata','home'].includes(k.toLowerCase()))
  const guard='const old=globalThis.fetch;globalThis.fetch=(url,opts)=>{if(String(url)==='+JSON.stringify(provider)+')return old('+JSON.stringify(local)+',opts);throw Error("Unexpected external address")};'
  await (await sqliteStore(dir,'production','migrate')).close()
  child=spawn(process.execPath,['--import','data:text/javascript,'+encodeURIComponent(guard),resolve(entry ?? '.output/server/index.mjs')],{
    env:{...Object.fromEntries(f),...bindings,TENON_DATA_DIR:dir,HOST:'127.0.0.1',NITRO_HOST:'127.0.0.1',PORT:port,NITRO_PORT:port,NODE_ENV:'production'},windowsHide:true,stdio:['ignore','pipe','pipe']})
  closed=once(child,'close')
  let log='';for(const s of [child.stdout,child.stderr])s.on('data',b=>{log=(log+b).slice(-3000)})
  for(let i=0;i<120;i++){
    assert.equal(child.exitCode,null,log)
    try {
      const response=await call('state')
      await response.body?.cancel()
      if (response.ok) return
    } catch {}
    await delay(200)
  }
  throw Error('Node startup failed '+log)
}
async function stop(interrupt=false){
  if(child){
    // POSIX 的 SIGTERM 会让运行时等待在途请求，有机会先超时结算。
    // 中断场景只终止本用例创建的子进程，并等待它完全退出后再打开同一数据库。
    const signal = interrupt ? 'SIGKILL' : 'SIGTERM'
    child.kill(signal)
    const [, received] = await closed
    child=undefined
    if (interrupt && process.platform !== 'win32') assert.equal(received,signal)
  }
  if(mf){await mf.dispose();mf=undefined}
}
async function call(path,data,extra={}){
  const options={method:data?'POST':'GET',headers:{origin:site,cookie,'content-type':'application/json','idempotency-key':randomUUID(),...extra},body:data&&JSON.stringify(data)}
  const res=target==='node'?await fetch(actual+'/api/'+path,options):await mf.dispatchFetch(site+'/api/'+path,options)
  if(res.headers.has('set-cookie'))cookie=res.headers.get('set-cookie').split(';')[0]
  return res
}
async function json(path,data,extra){const r=await call(path,data,extra);const result=await r.json();assert.equal(r.status,200,JSON.stringify(result));return result}
async function watch(taskId){const r=await call('ai/stream',{taskId});assert.equal(r.status,200);assert.match(r.headers.get('content-type'),/text\/event-stream/);return r}
async function firstPartial(id, stage) {
  const reader=(await watch(id)).body.getReader(), decoder=new TextDecoder('utf-8',{fatal:true})
  const received=[]
  let pending=''
  try {
    while(true){
      const {done,value}=await reader.read()
      if(done){ decoder.decode(); break }
      // Exercise arbitrary framing (including a split inside a multibyte character).
      for(let at=0;at<value.length;at+=2) pending+=decoder.decode(value.subarray(at,at+2),{stream:true})
      assert(pending.length<=128000,'oversized snapshot frame')
      for(let end;(end=pending.indexOf('\n\n'))>=0;){
        const packet=pending.slice(0,end).split('\n')
        pending=pending.slice(end+2)
        const data=packet.find(line=>line.startsWith('data: '))
        if(!packet.includes('event: snapshot')||!data)continue
        const {taskId,status,text}=JSON.parse(data.slice(6))
        assert.equal(taskId,id)
        assert(typeof text==='string')
        received.push({status,length:text.length})
        if(status==='pending'&&text==='第一段')return
      }
    }
    let persisted
    if(target==='node'){
      const db=new DatabaseSync(join(dir,'tenon.sqlite'),{readOnly:true})
      try{persisted=db.prepare('SELECT status, progress FROM tasks WHERE id=?').get(id)}finally{db.close()}
    }else{
      const db=await mf.getD1Database('DB')
      persisted=await db.prepare('SELECT status, progress FROM tasks WHERE id=?').bind(id).first()
    }
    assert.fail('partial snapshot missing: '+JSON.stringify({stage,received,persisted,posts,fixtureErrors}))
  }finally{await reader.cancel()}
}
async function age(id){
  // Skip a real five-minute wait only after actually terminating/reopening the process.
  if(target==='node'){const db=new DatabaseSync(join(dir,'tenon.sqlite'));try{assert.equal(db.prepare('UPDATE tasks SET dispatched_at=? WHERE id=? AND status=\'pending\' AND progress=\'streaming\'').run(Date.now()-400000,id).changes,1)}finally{db.close()}}
  else {const db=await mf.getD1Database('DB');assert.equal((await db.prepare("UPDATE tasks SET dispatched_at=? WHERE id=? AND status='pending'").bind(Date.now()-400000,id).run()).meta.changes,1)}
}
try{
  await open();await json('auth/register',{email:'reader@example.invalid',name:'Reader',password:randomUUID()})
  const initial=await json('state');assert.deepEqual(initial.providers.chatModels,['openai:small','openai:large'])
  const send=(prompt,extra)=>json('actions/ai.chat',{model:'openai:large',prompt},extra)
  const key={'idempotency-key':randomUUID()},one=await send('hello',key)
  assert.deepEqual(await send('hello',key),one)
  await firstPartial(one.taskId,'initial live stream')
  const reading=(await watch(one.taskId)).text()
  release();assert.match(await reading,/"status":"succeeded"/);assert.equal(posts,1)
  await stop();await open()
  assert.match(await (await watch(one.taskId)).text(),/第二段/);assert.equal(posts,1)
  if(target==='node'){
    const lost=await send('interrupt process')
    await firstPartial(lost.taskId,'new turn after runtime restart');assert.equal(posts,2)
    await stop(true)
    release()
    await open()
    await age(lost.taskId)
    for (let i=0;i<2;i++) assert.match(await (await watch(lost.taskId)).text(),/"status":"failed"/)
    assert.equal(posts,2)
  }else{
    // Deterministic persisted claim from an interrupted worker (no upstream request for this fixture).
    const lost=await send('interrupted isolate'),db=await mf.getD1Database('DB')
    await db.prepare("UPDATE tasks SET dispatched_at=?,progress='streaming' WHERE id=?").bind(Date.now(),lost.taskId).run()
    await stop();await open();await age(lost.taskId)
    assert.match(await (await watch(lost.taskId)).text(),/"status":"failed"/);assert.equal(posts,1)
  }
  const end=(await json('state')).data;assert.equal(end.reserved,0);assert.equal(end.balance,initial.data.balance-1)
  const stale=cookie
  await json('auth/logout',{})
  assert.equal((await call('ai/stream',{taskId:one.taskId},{cookie:stale})).status,401)
  assert.deepEqual(unexpected,[])
  console.log(target+': durable reserve, visible partial, client reconnect, same final after restart, interrupted claim releases once; mock upstream POST count '+posts)
} finally {release?.();await stop();upstream.closeAllConnections();await new Promise(r=>upstream.close(r));await rm(dir,{recursive:true,force:true})}
