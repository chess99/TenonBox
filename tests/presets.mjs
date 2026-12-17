import {randomUUID} from 'node:crypto'
import {spawn,spawnSync,execFileSync,execSync} from 'node:child_process'
import {existsSync,readFileSync,mkdtempSync,mkdirSync,writeFileSync,symlinkSync,rmSync} from 'node:fs'
import {resolve,join,dirname} from 'node:path'
import {setTimeout as wait} from 'node:timers/promises'
import assert from 'node:assert/strict'
import {chromium} from '@playwright/test'
import {createServer} from 'node:net'
import {once} from 'node:events'
import {DatabaseSync} from 'node:sqlite'
import {core,modules} from '../cli/modules.mjs'
import {distribution} from '../cli/files.mjs'
import {starterFiles} from '../src/contracts/ownership.ts'

const cli=resolve('cli/tenonbox.mjs')
const tool=(...args)=>JSON.parse(execFileSync(process.execPath,[cli,...args,'--json'],{encoding:'utf8',windowsHide:true}))
const run=(cwd,...args)=>execFileSync(process.execPath,args,{cwd,stdio:'inherit',windowsHide:true})
const channel=process.env.PLAYWRIGHT_CHANNEL || (existsSync(chromium.executablePath()) ? undefined : 'chrome')
let browser
const read=path=>JSON.parse(readFileSync(path,'utf8'))
mkdirSync('.data',{recursive:true})
const root=mkdtempSync(resolve('.data','presets-'))
const source=join(root,'release')
const tests={
  minimal:[],
  studio:['ai','support','agents','content','affiliate','showcase','billing'],
  content:['content','showcase','billing'],
  journal:['content'],
  creator:['billing','ai'],
  saas:['billing','support','affiliate','agents'],
  api:['billing','agents','support'],
  noSupport:['ai','agents','content','affiliate','showcase','billing'],
}
function presetArgs(name){
  return {
    noSupport: ['studio','--without','support'],
    journal: ['content','--without','billing,showcase'],
    creator: ['minimal','--with','ai'],
  }[name] ?? [name]
}
async function freePort(){
  const socket=createServer().listen(0,'127.0.0.1')
  await once(socket,'listening')
  const PORT=String(socket.address().port)
  await new Promise(done=>socket.close(done))
  return PORT
}

async function withServer(dir,check){
  const PORT=await freePort()
  const baseURL='http://127.0.0.1:'+PORT
  const child=spawn(process.execPath,['dist/server/platform/node.js'],{cwd:dir,windowsHide:true,
   env:{...process.env,PORT,HOST:'127.0.0.1',APP_URL:baseURL,TENON_SANDBOX:'true',TENON_DATA_DIR:join(dir,'.data'),DATABASE_URL:''}})
  child.stderr.pipe(process.stderr)
  try{
    const deadline=Date.now()+30_000
    let lastError
    while(Date.now()<deadline){
      assert.equal(child.exitCode,null,'服务提前退出')
      let response
      try{
        response=await fetch(baseURL+'/api/state',{signal:AbortSignal.timeout(2000)})
      }catch(error){
        lastError=error
        await wait(150)
        continue
      }
      assert.equal(response.status,200,baseURL)
      assert.equal((await response.json()).sandbox,true)
      return await check(baseURL)
    }
    throw Error(dir+' 本机沙盒未就绪 '+baseURL,{cause:lastError})
  }finally{
    if(child.exitCode===null){
      const stopped=once(child,'exit')
      child.kill()
      await stopped
    }
  }
}

function unitTests(dir){
  const result=spawnSync(process.execPath,['--import','tsx','--test','--test-reporter=tap','src/**/*.test.ts'],{
    cwd:dir,env:{...process.env,TEST_POSTGRES_URL:''},encoding:'utf8',windowsHide:true,stdio:['ignore','pipe','inherit'],
  })
  const report=result.stdout
  assert.equal(result.status,0,report)
  const passed=Number(report.match(/^# pass (\d+)/m)?.[1])
  assert.ok(passed>=10,report)
  assert.match(report,/^# fail 0$/m)
  console.log(dir,passed+' 项单测通过',report.match(/^# skipped (\d+)/m)?.[1]+' 项跳过')
}

async function checkUpgrade(dir,users){
  assert(tool('add','billing,affiliate','--dir',dir,'--source',source).ok)
  assert(tool('check','--dir',dir,'--source',source).ok)
  execSync('npm run check:arch',{cwd:dir,stdio:'inherit',windowsHide:true})
  build(dir)
  await withServer(dir,async baseURL=>{
    const session=async (op,data)=>{
      const client=await browser.newContext({baseURL})
      const post=async (path,data)=>{
        const response=await client.request.post('/api/'+path,{data,headers:{Origin:baseURL,'Idempotency-Key':randomUUID()}})
        assert.equal(response.status(),200,path)
        return response.json()
      }
      await post('auth/'+op,data)
      const state=async ()=>(await (await client.request.get('/api/state')).json()).data
      const code=(await state()).referralCode
      assert.match(code,/^[A-F0-9]{16}$/)
      const buy=async ()=>{
        const before=(await state()).balance
        const {orderId}=await post('actions/billing.checkout',{planId:'spark'})
        assert.ok(orderId)
        await post('actions/billing.pay',{orderId})
        assert.equal((await state()).balance,before+100)
      }
      return {state,buy,code,client}
    }
    const first=await session('login',users[0])
    const second=await session('login',users[1])
    await first.buy()
    const referred=await session('register',{name:'新用户',email:'new@example.org',password:randomUUID(),ref:second.code})
    assert.equal(new Set([first.code,second.code,referred.code]).size,3)
    assert.equal((await second.state()).affiliate.available,0)
    await referred.buy()
    assert.equal((await second.state()).affiliate.available,180)
    for(const account of [first,second,referred])await account.client.close()
    console.log('minimal 加装计费与推广，旧账户购买、新用户返佣通过')
  })
}

function build(dir){
  run(dir,resolve('node_modules/typescript/bin/tsc'),'--noEmit')
  run(dir,resolve('node_modules/typescript/bin/tsc'),'-p','tsconfig.server.json')
  run(dir,resolve('node_modules/vite/bin/vite.js'),'build','--logLevel','error')
}

function checkProject(dir,framework,name,features){
  const ci=readFileSync(join(dir,'.github/workflows/verify.yml'),'utf8')
  if(framework==='vite')assert.doesNotMatch(ci,/adapters\//)
  for(const adapter of ['start','next']){
    assert.equal(ci.includes('adapters/'+adapter),framework===adapter)
    assert.equal(existsSync(join(dir,'adapters',adapter)),framework===adapter)
  }
  for(const test of ['src/domain/core.test.ts','src/platform/core.test.ts','src/platform/storage.test.ts',
    'src/platform/settings.test.ts','src/platform/db/schema.test.ts','src/platform/databases.test.ts',
    'tests/e2e.ts','tests/core.spec.ts'])assert.ok(existsSync(join(dir,test)),test)
  if(name==='noSupport'){
    for(const file of ['src/domain/support.ts','src/domain/support.test.ts','src/platform/support.test.ts',
      'src/ui/Support.tsx','tests/support.spec.ts'])assert.ok(!existsSync(join(dir,file)),file)
    for(const key of ['billing','ai','content','affiliate','showcase'])
      assert.ok(existsSync(join(dir,'src/domain/'+key+'.test.ts')),key)
    for(const key of ['billing','ai','content','agents']){
      assert.ok(existsSync(join(dir,'src/platform/'+key+'.test.ts')),key)
      assert.ok(existsSync(join(dir,'tests/'+key+'.spec.ts')),key)
    }
    assert.ok(existsSync(join(dir,'src/platform/affiliate.test.ts')))
  }
  const config=read(join(dir,'src/product.json'))
  assert.deepEqual(config.features.toSorted(),features.toSorted())
  const manifest=read(join(dir,'.tenonbox.json'))
  assert.equal(manifest.framework,framework)
  assert.deepEqual(manifest.modules,config.features)
  const pkg=read(join(dir,'package.json'))
  const lock=read(join(dir,'package-lock.json'))
  for(const [key,spec] of Object.entries(modules)){
    for(const file of spec.files){
      const included=features.includes(key) && (!file.startsWith('adapters/') || file.startsWith('adapters/'+framework+'/'))
      assert.equal(existsSync(join(dir,file)),included,dir+' '+file)
      assert.equal(Object.hasOwn(manifest.files,file),included,file)
    }
    for(const dep of spec.npmDeps){
      assert.equal(Object.hasOwn(pkg.dependencies,dep),features.includes(key))
      assert.equal(Object.hasOwn(lock.packages,'node_modules/'+dep),features.includes(key))
    }
  }
  assert.equal(!!pkg.dependencies['react-markdown'],features.includes('content'))
  const files=distribution(framework,features)
  assert.equal(manifest.format,2)
  assert.deepEqual([...Object.keys(manifest.files),...starterFiles].sort(),files.sort())
  const report=tool('check','--dir',dir,'--source',framework==='vite'?source:'.')
  assert.deepEqual({...report.plan,starter:report.plan.starter.sort()},
    {add:[],replace:[],remove:[],preserve:[],starter:starterFiles.toSorted(),conflicts:[]})
  assert.ok(tool('upgrade','verify','--dir',dir).ok)
  execSync('npm run check:arch',{cwd:dir,stdio:'inherit',windowsHide:true})
  return {files,pkg}
}

function checkAdapter(framework,name){
  const dir=join(root,framework+'-'+name)
  const adapter='adapters/'+framework
  // 默认生成的 Vite 发行副本没有适配器，创建和加装均从完整仓库读取。
  assert(tool('create',dir,'--framework',framework,'--preset',...presetArgs(name),'--source','.').ok)
  for(const path of ['node_modules',adapter+'/node_modules']){
    assert.ok(existsSync(path),'缺少依赖，请先执行 npm ci --prefix '+dirname(path))
    symlinkSync(resolve(path),join(dir,path),'junction')
  }
  function verify(features){
    console.log(framework,name,features)
    checkProject(dir,framework,name,features)
    const options={cwd:dir,stdio:'inherit',windowsHide:true,env:{...process.env,NEXT_TELEMETRY_DISABLED:'1'}}
    execSync('npm run build --prefix '+adapter,options)
    execSync('npm test --prefix '+adapter,options)
  }
  verify(tests[name])
  if(name==='noSupport')unitTests(dir)
  if(framework==='start' && name==='minimal'){
    const result=tool('add','billing','--dir',dir,'--source','.')
    assert.ok(result.plan.add.includes('adapters/start/src/routes/pricing.tsx'))
    verify(['billing'])
  }
}

const actions={ai:'ai.create',support:'ticket.open',content:'post.publish',affiliate:'affiliate.withdraw',showcase:'submission.create',billing:'billing.checkout'}
try{
 for(const framework of ['start','next']){
  checkAdapter(framework,'minimal')
  checkAdapter(framework,'journal')
 }
 checkAdapter('start','noSupport')
 browser=await chromium.launch({channel})
 assert(tool('create',source).ok)
 for(const [name,features] of Object.entries(tests)){
  const dir=join(root,name)
  assert(tool('create',dir,'--preset',...presetArgs(name),'--source',source).ok)
  assert(!['.git','.env','.dev.vars','dist','.data','node_modules'].some(file=>existsSync(join(dir,file))))
  if(name==='minimal')writeFileSync(join(dir,'src/ui/ReviewPage.tsx'),'export const ReviewPage = () => <main />')
  const {files,pkg}=checkProject(dir,'vite',name,features)
  build(dir)
  if(name==='minimal'||name==='noSupport')unitTests(dir)
  if(name==='minimal'){
    execFileSync(process.execPath,[resolve('node_modules/@playwright/test/cli.js'),'test','tests/core.spec.ts'],{
      cwd:dir,env:{...process.env,PLAYWRIGHT_CHANNEL:channel,TENON_E2E_PORT:await freePort()},stdio:'inherit',windowsHide:true,
    })
  }
  const users=[{name:'Review',email:'review@example.org',password:randomUUID()},
    {name:'第二位用户',email:'second@example.org',password:randomUUID()}]
  await withServer(dir,async baseURL=>{
   const page=await browser.newPage({baseURL})
   try{
    await page.goto('/')
    await page.locator('h1').first().waitFor({state:'attached',timeout:5000})
    const title=await page.locator('h1').first().textContent()
    assert(title && !/404|不存在|找不到/.test(title))
    if(name==='creator')assert.match(title,/创作台/)
    const post=(path,data)=>page.request.post('/api/'+path,{data,headers:{Origin:baseURL,'Idempotency-Key':randomUUID()}})
    assert.equal((await post('auth/register',users[0])).ok(),true)
    const db=new DatabaseSync(join(dir,'.data','tenon.sqlite'),{readOnly:true})
    const tables=db.prepare("SELECT name FROM sqlite_schema WHERE type='table' ORDER BY name").all().map(v=>v.name)
    db.close()
    assert.deepEqual(tables,[...core.tables,...features.flatMap(k=>modules[k].tables)].sort())
    if(name==='minimal')assert.equal(tables.length,17)
    if(name==='journal')assert.equal(tables.length,18)
    const state=await (await page.request.get('/api/state')).json()
    assert.equal(state.user.role,'admin')
    assert.equal(state.data.admin.funnel.registered,1)
    assert((await post('actions/workspace.read',{})).ok())
    assert((await page.request.get('/sitemap.xml')).ok())
    if(name==='minimal'||name==='journal'){
      run(dir,'--input-type=module','-e',`
        import {sqliteStore} from './src/platform/local.ts'
        import {backup,verify} from './src/platform/backup.ts'
        import {maintain} from './src/platform/db/select.ts'
        import assert from 'node:assert/strict'
        const db=await sqliteStore('.data')
        const key=crypto.randomUUID()
        await maintain(db)
        const archive=verify(await backup(db,key),key)
        assert.deepEqual(Object.keys(archive.tables).sort(),${JSON.stringify(tables)})
        await db.close()
      `)
    }
    const ops=await (await page.request.get('/api/operations')).json()
    for(const [feature,op] of Object.entries(actions)){
      assert.equal(ops.some(x=>x.name===op),features.includes(feature),name+' - '+op)
    }
    for(const [feature,keys] of Object.entries({ai:['tasks','conversations','conversation'],agents:['agents'],billing:['orders','ledger'],support:['tickets'],
      affiliate:['withdrawals'],showcase:['submissions']})){
      for(const key of keys)assert.equal(ops.some(x=>x.name==='my.'+key),features.includes(feature))
    }
    const schema=await (await page.request.get('/api/openapi.json')).json()
    for(const [key,spec] of Object.entries(modules)){
      if(features.includes(key))continue
      for(const op of [...spec.operations,...(spec.platformActions??[])]){
        assert(!schema.paths['/api/actions/'+op])
        assert([403,404].includes((await post('actions/'+op,{})).status()),name+' '+op)
      }
    }
    assert.equal((await page.request.get('/api/posts')).status(),features.includes('content')?200:404)
    assert.equal((await page.request.get('/api/showcase')).status(),features.includes('showcase')?200:404)
    if(features.includes('content')){
      assert((await post('actions/post.publish',{title:'首篇',slug:'first',body:'正文'})).ok())
      assert.equal((await (await page.request.get('/api/posts/first')).json()).body,'正文')
    }
    if(features.includes('billing')){
      const checkout=await post('actions/billing.checkout',{planId:'spark'})
      assert(checkout.ok())
      const {orderId}=await checkout.json()
      assert((await post('actions/billing.pay',{orderId})).ok())
      assert.equal((await (await page.request.get('/api/state')).json()).data.balance,130)
    }
    if(!features.includes('billing'))assert([403,404].includes((await post('payments/stripe/session',{})).status()))
    if(!features.includes('ai'))assert([403,404].includes((await post('ai/run',{})).status()))
    if(!features.includes('agents'))assert([403,404].includes((await post('mcp',{})).status()))
    if(features.includes('ai')){
      const task=await post('actions/ai.create',{kind:'image',prompt:'群山'})
      assert(task.ok())
      assert((await post('actions/ai.finish',{taskId:(await task.json()).taskId,success:true})).ok())
    }
    if(features.includes('agents'))assert((await post('actions/agent.create',{name:'Tool',scopes:['workspace.read']})).ok())
    if(features.includes('support'))assert((await post('actions/ticket.open',{subject:'测试',body:'问题'})).ok())
    await page.reload()
    await page.locator('h1').first().waitFor({state:'attached',timeout:5000})
    await page.getByTitle('English').click()
    await page.getByTitle('Toggle theme').click()
    await page.setViewportSize({width:390,height:844})
    await page.getByTitle('简体中文').click()
    await page.getByTitle('切换主题').click()
    assert.equal(await page.locator('html').getAttribute('lang'),'zh-CN')
    console.log(name,title,files.length+' 个文件',tables.length+' 张表',Object.keys(pkg.dependencies).length+' 个直接依赖','✓')
    if(name==='minimal')assert.ok((await post('auth/register',users[1])).ok())
   }finally{await page.close()}
  })
  if(name==='minimal')await checkUpgrade(dir,users)
 }
}finally{
  try{await browser?.close()}finally{
    assert.equal(dirname(root),resolve('.data'))
    rmSync(root,{recursive:true,force:true,maxRetries:5,retryDelay:200})
  }
}
