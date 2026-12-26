import { localD1 } from '../../tests/local-d1.ts'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { spawn, execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { DatabaseSync } from 'node:sqlite'
import { pathToFileURL } from 'node:url'
import { sql } from 'drizzle-orm'
import { enabled } from '../product.ts'
import { scheduled } from './runtime.worker.server.ts'
import { snapshot, restore } from './backup.ts'
import { sqliteStore } from './local.ts'
import { openD1 } from './db/runtime.ts'
import { createApi } from './api.ts'
import { fixture, other, person } from './fixtures.ts'

const synthetic = {
  REPLICATE_API_TOKEN: 'fixture', REPLICATE_VIDEO_VERSION: 'fixture',
  IMAGE_PUT_URL: 'https://store.invalid/write', IMAGE_PUBLIC_URL: 'https://read.invalid',
  IMAGE_WRITE_TOKEN: 'fixture',
}
const cdn = 'https://example.replicate.delivery/movie'
const apiRoot = 'https://api.replicate.com/v1/predictions'
const hostEnv = () => Object.fromEntries(['PATH','SYSTEMROOT','TEMP','TMP','LOCALAPPDATA','WINDIR'].flatMap(k =>
  process.env[k] ? [[k, process.env[k]!]] : []))
const jsonHeaders = { 'content-type': 'application/json' }

test('常驻 Node 重启后关掉所有页面，原预测在真实定时器中交付，只扣一次积分', {skip: !enabled('ai')}, async t => {
  const dir = resolve('.data')
  await mkdir(dir, { recursive: true })
  const root = await mkdtemp(join(dir, 'task-resume-'))
  // 为重启验收构建独立产物，避免与主工程的 Node / Worker 构建争用 Vite 锁或改写服务中的资源。
  let child: ReturnType<typeof spawn> | undefined
  const stop = async () => {
    if (!child || child.exitCode !== null || child.signalCode) return
    const ended = once(child,'exit'); child.kill(); await ended; child = undefined
  }
  t.after(async () => { await stop(); await rm(root, { recursive:true, force:true }) })
  const app = join(root, 'app')
  await mkdir(app)
  for (const entry of ['src','public','package.json','tsconfig.json','vite.config.ts','wrangler.jsonc']) {
    await cp(entry, join(app,entry), { recursive:true, filter: file => !file.endsWith('.test.ts') })
  }
  await promisify(execFile)(process.execPath, [resolve('node_modules/vite/bin/vite.js'), 'build'], {
    cwd: app, windowsHide:true, maxBuffer:8*1024*1024,
  })
  const log = join(root, 'calls.txt'), preload = join(root, 'mock.mjs')
  await writeFile(preload, `import { appendFileSync } from 'node:fs'
    globalThis.fetch = async (input, opts) => {
      const url = String(input), record = v => appendFileSync(${JSON.stringify(log)}, v+'\\n')
      if (url === ${JSON.stringify(apiRoot)} && opts.method === 'POST') {
        record('enqueue'); return Response.json({id:'original',status:'starting'})
      }
      if (url === ${JSON.stringify(apiRoot + '/original')}) {
        record('query'); return Response.json({id:'original',status:'succeeded',output:${JSON.stringify(cdn)}})
      }
      if (url === ${JSON.stringify(cdn)}) { record('download'); return new Response('....ftypisom') }
      if (url.startsWith('https://store.invalid/write/') && opts.method === 'PUT') {
        record('put'); return new Response(null,{status:201})
      }
      record('unexpected'); throw Error('仅允许本机内存模拟')
    }`)
  const probe = createServer().listen(0,'127.0.0.1')
  await once(probe,'listening')
  const port = (probe.address() as {port:number}).port
  await new Promise<void>(res => probe.close(() => res()))
  const origin = 'http://127.0.0.1:' + port
  const signingKey = crypto.randomUUID() + crypto.randomUUID()
  async function start() {
    const proc = spawn(process.execPath, ['--import',pathToFileURL(preload).href,
      join(app,'.output/server/index.mjs')], { cwd:app, env: { ...hostEnv(), ...synthetic, TENON_SANDBOX:'false',
        APP_URL: origin, BETTER_AUTH_SECRET: signingKey, TENON_DATA_DIR: root, HOST:'127.0.0.1', PORT:String(port),
        NITRO_HOST:'127.0.0.1', NITRO_PORT:String(port), NODE_ENV:'production' }, windowsHide:true })
    child = proc
    let errors = ''
    proc.stderr.on('data', b => { errors += b.toString() })
    await new Promise<void>((ok,fail) => {
      const timer = setTimeout(() => fail(Error('本机服务未就绪 ' + errors)), 45000)
      proc.stdout.on('data', b => { if (b.toString().includes('Listening on:')) { clearTimeout(timer); ok() } })
      proc.once('exit', () => { clearTimeout(timer); fail(Error(errors)) })
    })
  }
  await (await sqliteStore(root,'production','migrate')).close()
  await start()
  // 首次启动日志可能先于 HTTP 就绪。只重试无副作用的探测，不能重复注册或提交生成。
  let ready = false, cause: unknown
  for (let attempt = 0; attempt < 100 && child?.exitCode === null; attempt++) {
    try {
      const response = await fetch(origin+'/api/state',{signal:AbortSignal.timeout(1500)})
      if (!response.ok) throw Error('HTTP '+response.status)
      ready = (await response.json()).sandbox === false
      if (ready) break
    } catch (error) { cause = error }
    await sleep(100)
  }
  if (!ready) throw Error('本机生产入口未就绪', {cause})
  const post = (path:string, data:object, cookie='') => fetch(origin + '/api/' + path, {
    method:'POST', headers:{ ...jsonHeaders,origin,cookie,'idempotency-key':crypto.randomUUID() }, body:JSON.stringify(data),
  })
  const signup = await post('auth/register', person)
  assert.equal(signup.status,200,await signup.clone().text()); const cookie = signup.headers.get('set-cookie')!.split(';')[0]
  const {taskId} = await (await post('actions/ai.create',{kind:'video',prompt:'test'},cookie)).json()
  assert.ok(taskId)
  assert.equal((await (await post('ai/run',{taskId,provider:'replicate'},cookie)).json()).pending,true)
  await stop()
  const target = join(root,'tenon.sqlite')
  await start() // 之后没有任何 HTTP 请求，仅观察 SQLite。
  const observer = new DatabaseSync(target,{readOnly:true})
  try {
    let row
    const until = Date.now() + 45000
    do {
      row = observer.prepare('SELECT status,output,progress FROM tasks WHERE id=?').get(taskId)
      if (row?.status === 'succeeded') break
      await sleep(200)
    } while (Date.now()<until)
    assert.equal(row?.status,'succeeded')
    assert.equal(row?.progress,'delivered')
    assert.match(String(row?.output),/^https:\/\/read\.invalid\//)
    assert.deepEqual(observer.prepare('SELECT type FROM credit_ledger WHERE source_id=? ORDER BY created_at').all(taskId).map(r=>r.type), ['reserve','consume'])
  } finally { observer.close() }
  assert.deepEqual((await readFile(log,'utf8')).trim().split(/\r?\n/), ['enqueue','query','download','put'])
})

test('Workers 定时事件复查已绑定 D1 的原任务；并发、短暂下载失败及写入不确定时不重复生成或记账', {skip:!enabled('ai')}, async t => {
  const proxy = await localD1()
  t.after(()=>proxy.dispose())
  const origin='https://test.invalid'
  const env = {APP_URL:origin, BETTER_AUTH_SECRET:crypto.randomUUID()+crypto.randomUUID(), ...synthetic, DB:proxy.env.DB, ASSETS:{fetch:async()=>new Response(null,{status:404})} }
  const db = await openD1(env.DB,'production'), api = createApi(db,env)
  let jobs=0, checks=0, downloads=0, puts=0, mode='retry'
  const violation:string[]=[]
  t.mock.method(globalThis,'fetch',async (url:URL|string, opts:RequestInit={}) => {
    const addr=String(url)
    if (addr===apiRoot && opts.method==='POST') return Response.json({id:'test'+(++jobs),status:'starting'})
    if (addr===apiRoot+'/test'+jobs) { checks++; return Response.json({id:'test'+jobs,status:'succeeded',output:cdn}) }
    if (addr===cdn) { downloads++; return mode==='retry' ? new Response(null,{status:429}) : new Response('....ftypisom') }
    if (addr.startsWith(synthetic.IMAGE_PUT_URL+'/') && opts.method==='PUT') {
      puts++; if (mode==='uncertain') throw Error('模拟存储响应丢失'); return new Response(null,{status:201})
    }
    violation.push(addr); throw Error('非模拟地址')
  })
  const post=(path:string,data:object,cookie='')=>api(new Request(origin+'/api/'+path,{
    method:'POST',headers:{origin,cookie,...jsonHeaders,'idempotency-key':crypto.randomUUID()},body:JSON.stringify(data),
  }))
  const signup=await post('auth/register',person)
  assert.equal(signup.status,200,await signup.clone().text())
  const cookie=signup.headers.get('set-cookie')!.split(';')[0]
  const create=async()=>{
    const {taskId}=await (await post('actions/ai.create',{kind:'video',prompt:'test'},cookie)).json()
    assert.equal((await (await post('ai/run',{taskId,provider:'replicate'},cookie)).json()).pending,true)
    return taskId as string
  }
  const tick=()=>scheduled(env)
  const due=(id:string)=>db.atomic([{query:sql`UPDATE tasks SET next_poll_at=0 WHERE id=${id}`,expected:1}])
  const task=await create(); await due(task); await tick()
  const peek=async(id:string)=>(await db.rows(sql`SELECT status, progress, next_poll_at, output FROM tasks WHERE id=${id}`))[0]
  assert.equal((await peek(task)).progress,'download_throttled')
  assert(Number((await peek(task)).next_poll_at)>Date.now())
  await tick(); assert.equal(checks,1)
  mode='success'; await due(task); await Promise.all([tick(),tick(),post('ai/run',{taskId:task,provider:'replicate'},cookie)])
  assert.equal((await peek(task)).status,'succeeded'); assert.equal(puts,1)
  mode='uncertain'
  const second=await create(); await due(second); await tick(); await tick()
  assert.equal((await peek(second)).progress,'storage_unconfirmed')
  assert.equal((await peek(second)).status,'failed'); assert.equal(puts,2)
  const third=await create()
  // 活跃租约保护原写入者，超时后允许恢复同一预测，两个领取者仍只结算一次。
  mode='success'
  await db.atomic([{query:sql`UPDATE tasks SET progress='storing', next_poll_at=0, polling_at=${Date.now()} WHERE id=${third}`,expected:1}])
  await Promise.all([tick(),post('ai/run',{taskId:third,provider:'replicate'},cookie)])
  assert.equal((await peek(third)).status,'pending')
  await db.atomic([{query:sql`UPDATE tasks SET polling_at=${Date.now()-121000} WHERE id=${third}`,expected:1}])
  await Promise.all([tick(),post('ai/run',{taskId:third,provider:'replicate'},cookie)])
  assert.equal((await peek(third)).progress,'delivered')
  assert.deepEqual([jobs,checks,downloads,puts],[3,4,4,3]); assert.deepEqual(violation,[])
  const ledger=await db.rows(sql`SELECT type,COUNT(*) AS n FROM credit_ledger WHERE source_id IN (${task},${second},${third}) GROUP BY type`)
  assert.deepEqual(Object.fromEntries(ledger.map(r=>[r.type,r.n])),{consume:2,release:1,reserve:3})
})

test('命名站点 CLI 和 MCP 使用同一只读权限；匿名、普通用户、缺少范围及撤销后均不可读', {skip:!enabled('agents')}, async t => {
  const {db,execute,register}=await fixture(); t.after(()=>db.close())
  const owner=await register(), member=await register(other)
  const post=(name:string,input:object,headers:Record<string,string>={})=>execute('actions/'+name,input,headers)
  assert.equal((await post('site.health',{})).status,401)
  assert.equal((await post('site.health',{},member.headers)).status,403)
  assert.equal((await post('site.health',{site:'another'},owner.headers)).status,400)
  const token=async(scope:string)=> (await (await post('agent.create',{name:'test',scopes:[scope]},owner.headers)).json())
  const group=await (await post('role.save',{name:'站点健康',scopes:['site.health']},owner.headers)).json()
  const grant=await (await post('role.assign',{id:group.id,revision:group.revision,userId:member.user.id,assigned:true},owner.headers)).json()
  const delegated=await (await post('agent.create',{name:'巡检',scopes:['site.health']},member.headers)).json()
  assert.equal((await post('site.health',{},{authorization:'Bearer '+delegated.token})).status,200)
  await post('role.assign',{id:group.id,revision:grant.revision,userId:member.user.id,assigned:false},owner.headers)
  assert.equal((await post('site.health',{},{authorization:'Bearer '+delegated.token})).status,401)
  const limited=await token('site.health'), unrelated=await token('workspace.read')
  const headers={authorization:'Bearer '+limited.token}
  const mcp=(method:string,params:object)=>execute('mcp',{jsonrpc:'2.0',id:1,method,params},headers)
  const tools=(await (await mcp('tools/list',{})).json()).result.tools
  assert.deepEqual(tools.map((tool:{name:string})=>tool.name),['site.health'])
  assert.equal(tools[0].annotations.readOnlyHint,true)
  assert.equal((await post('site.health',{}, {authorization:'Bearer '+unrelated.token})).status,403)
  assert.equal((await post('delivery.retry',{id:'x'},headers)).status,403)
  await db.atomic([{query:sql`INSERT INTO outbox_deliveries (id,operation,created_at,channel,status,attempts,next_at,payload_json)
    VALUES ('test','private-operation',1,'private-channel','failed',3,2,'{}')`,expected:1}])
  const health=(await (await mcp('tools/call',{name:'site.health',arguments:{}})).json()).result.structuredContent
  assert.equal(health.queues.notificationFailed,1)
  assert.equal(health.status,'attention'); assert.deepEqual(health.alerts,['review_failed_notifications'])
  assert.ok(!JSON.stringify(health).includes('private-'))
  // HTTP 客户端走真实 loopback，但不接受任意路径、操作或请求参数。
  let calls=0
  const server=createServer(async(req,res)=>{
    assert.equal(req.url,'/api/actions/site.health'); assert.equal(req.method,'POST'); calls++
    let body=''; for await (const chunk of req) body+=chunk
    const response=await post('site.health',JSON.parse(body),{authorization:req.headers.authorization!})
    res.writeHead(response.status,jsonHeaders);res.end(await response.text())
  }).listen(0,'127.0.0.1')
  await once(server,'listening');t.after(()=>new Promise<void>(done=>server.close(()=>done())))
  const origin='http://127.0.0.1:'+(server.address() as {port:number}).port
  const env={...hostEnv(),TENON_SITE_QA_URL:origin,TENON_SITE_QA_TOKEN:limited.token}
  const command=(...args:string[])=>promisify(execFile)(process.execPath,['cli/site-status.mjs',...args],{env,windowsHide:true})
  const result=JSON.parse((await command('qa','--json')).stdout)
  assert.equal(result.origin,origin);assert.equal(result.site,'qa');assert.deepEqual(result.queues,health.queues)
  assert(!JSON.stringify(result).includes(limited.token))
  await assert.rejects(command('absent'))
  await assert.rejects(command('retry','qa')); assert.equal(calls,1)
  await post('agent.revoke',{id:limited.id},owner.headers)
  await assert.rejects(command('qa'), (e:unknown)=>typeof e==='object' && !!e && 'stdout' in e && String(e.stdout).includes('HTTP 401'))
  const rows=await db.unit(tx=>tx.rows(sql`SELECT status,attempts FROM outbox_deliveries WHERE id='test'`))
  assert.deepEqual({...rows[0]},{status:'failed',attempts:3})
})

test('任务归档保留可恢复的存储租约，缺列快照被拒绝', {skip:!enabled('ai')}, async t=>{
  const {db,register,execute}=await fixture()
  const sink=await sqliteStore(':memory:'), bad=await sqliteStore(':memory:')
  t.after(async()=>{await db.close();await sink.close();await bad.close()})
  const {headers}=await register()
  const create=async()=> (await (await execute('actions/ai.create',{kind:'video',prompt:'old'},headers)).json()).taskId
  const ready=await create(), uncertain=await create()
  const tables=await snapshot(db)
  const archive={version:3 as const,createdAt:Date.now(),mode:'sandbox' as const,tables}
  for(const task of tables.tasks) {
    Object.assign(task,{provider:'replicate',prediction_id:task.id,dispatched_at:1,polling_at:task.id===uncertain?2:null,
      progress:task.id===uncertain?'storing':'provider_running'})
  }
  const broken=structuredClone(archive)
  delete broken.tables.tasks[0].progress
  await assert.rejects(restore(bad,broken,true))
  await restore(sink,archive,true)
  const rows=(await snapshot(sink)).tasks
  assert.equal(rows.find(r=>r.id===ready)?.progress,'provider_running')
  assert.equal(rows.find(r=>r.id===uncertain)?.progress,'storing')
  assert.equal(rows.find(r=>r.id===uncertain)?.polling_at,2)
})
