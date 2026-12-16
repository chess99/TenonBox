import {randomUUID} from 'node:crypto'
import {spawn,execFileSync,execSync} from 'node:child_process'
import {existsSync,readFileSync,mkdtempSync,mkdirSync} from 'node:fs'
import {resolve,join} from 'node:path'
import {setTimeout as wait} from 'node:timers/promises'
import assert from 'node:assert/strict'
import {chromium} from '@playwright/test'
import {createServer} from 'node:net'
import {once} from 'node:events'
import {DatabaseSync} from 'node:sqlite'
import {core,modules} from '../cli/modules.mjs'
import {distribution} from '../cli/files.mjs'

const cli=resolve('cli/tenonbox.mjs')
const tool=(...args)=>JSON.parse(execFileSync(process.execPath,[cli,...args,'--json'],{encoding:'utf8',windowsHide:true}))
const run=(cwd,...args)=>execFileSync(process.execPath,args,{cwd,stdio:'inherit',windowsHide:true})
const browser=await chromium.launch({channel:process.env.PLAYWRIGHT_CHANNEL || undefined})
const read=path=>JSON.parse(readFileSync(path,'utf8'))
mkdirSync('.data',{recursive:true})
const root=mkdtempSync(resolve('.data','presets-'))
const source=join(root,'release')
const tests={
  studio:['ai','support','agents','content','affiliate','showcase','billing'],
  content:['content','showcase','billing'],
  journal:['content'],
  creator:['billing','ai'],
  minimal:[],
  saas:['billing','support','affiliate','agents'],
  api:['billing','agents','support']
}
const actions={ai:'ai.create',support:'ticket.open',content:'post.publish',affiliate:'affiliate.withdraw',showcase:'submission.create',billing:'billing.checkout'}
try{
 assert(tool('create',source).ok)
 for(const [name,features] of Object.entries(tests)){
  const dir=join(root,name)
  const options = {
    journal: ['content', '--without', 'billing,showcase'],
    creator: ['minimal', '--with', 'ai'],
  }[name] ?? [name]
  assert(tool('create',dir,'--preset',...options,'--source',source).ok)
  assert(!['.git','.env','.dev.vars','dist','.data','node_modules'].some(file=>existsSync(join(dir,file))))
  const config=read(join(dir,'src/product.json'))
  assert.deepEqual(config.features.toSorted(),features.toSorted())
  const manifest=read(join(dir,'.tenonbox.json'))
  assert.deepEqual(manifest.modules,config.features)
  const pkg=read(join(dir,'package.json'))
  const lock=read(join(dir,'package-lock.json'))
  for(const [key,spec] of Object.entries(modules)){
    for(const file of spec.files){
      assert.equal(existsSync(join(dir,file)),features.includes(key),name+' '+file)
      assert.equal(Object.hasOwn(manifest.files,file),features.includes(key),file)
    }
    for(const dep of spec.npmDeps){
      assert.equal(Object.hasOwn(pkg.dependencies,dep),features.includes(key))
      assert.equal(Object.hasOwn(lock.packages,'node_modules/'+dep),features.includes(key))
    }
  }
  assert.equal(!!pkg.dependencies['react-markdown'],features.includes('content'))
  const files=distribution('vite',features)
  assert.deepEqual([...Object.keys(manifest.files),'src/product.json'].sort(),files.sort())
  assert(tool('check','--dir',dir,'--source',source).ok)
  execSync('npm run check:arch',{cwd:dir,stdio:'inherit',windowsHide:true})
  run(dir,resolve('node_modules/typescript/bin/tsc'),'--noEmit')
  run(dir,resolve('node_modules/typescript/bin/tsc'),'-p','tsconfig.server.json')
  run(dir,resolve('node_modules/vite/bin/vite.js'),'build','--logLevel','error')
  const socket=createServer().listen(0,'127.0.0.1')
  await once(socket,'listening')
  const PORT=String(socket.address().port)
  await new Promise(done=>socket.close(done))
  const baseURL='http://127.0.0.1:'+PORT
  const child=spawn(process.execPath,['dist/server/platform/node.js'],{cwd:dir,windowsHide:true,
   env:{...process.env,PORT,HOST:'127.0.0.1',APP_URL:baseURL,TENON_SANDBOX:'true',TENON_DATA_DIR:join(dir,'.data'),DATABASE_URL:''}})
  child.stderr.pipe(process.stderr)
  const page=await browser.newPage({baseURL})
  try{
   for(let i=0;i<50;i++){
    try{if((await fetch(baseURL+'/api/state')).ok)break}catch{}
    await wait(100)
   }
   await page.goto('/')
   await page.locator('h1').first().waitFor({state:'attached',timeout:5000})
   const title=await page.locator('h1').first().textContent()
   assert(title && !/404|不存在|找不到/.test(title))
   if(name==='creator')assert.match(title,/创作台/)
   const post=(path,data)=>page.request.post('/api/'+path,{data,headers:{Origin:baseURL,'Idempotency-Key':randomUUID()}})
   assert.equal((await post('auth/register',{name:'Review',email:'review@example.org',password:randomUUID()})).ok(),true)
   const db=new DatabaseSync(join(dir,'.data','tenon.sqlite'),{readOnly:true})
   const tables=db.prepare("SELECT name FROM sqlite_schema WHERE type='table' ORDER BY name").all().map(v=>v.name)
   db.close()
   assert.deepEqual(tables,[...core.tables,...features.flatMap(k=>modules[k].tables)].sort())
   if(name==='minimal')assert.equal(tables.length,16)
   if(name==='journal')assert.equal(tables.length,17)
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
  }finally{child.kill();await page.close()}
 }
}finally{await browser.close()}
