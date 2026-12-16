import {randomUUID} from 'node:crypto'
import {spawn,execFileSync} from 'node:child_process'
import {existsSync,readFileSync,mkdtempSync,mkdirSync} from 'node:fs'
import {resolve,join} from 'node:path'
import {setTimeout as wait} from 'node:timers/promises'
import assert from 'node:assert/strict'
import {chromium} from '@playwright/test'
import {createServer} from 'node:net'
import {once} from 'node:events'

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
  content:['content','showcase','billing','support'],
  minimal:[],
  saas:['billing','support','affiliate','agents'],
  api:['billing','agents','support']
}
const actions={ai:'ai.create',support:'ticket.open',content:'post.publish',affiliate:'affiliate.withdraw',showcase:'submission.create',billing:'billing.checkout'}
try{
 assert(tool('create',source).ok)
 for(const [name,features] of Object.entries(tests)){
  const dir=join(root,name)
  assert(tool('create',dir,'--preset',name,'--source',source).ok)
  assert(!['.git','.env','.dev.vars','dist','.data','node_modules'].some(file=>existsSync(join(dir,file))))
  const config=read(join(dir,'src/product.json'))
  assert.deepEqual(config.features.sort(),features.sort())
  assert(tool('check','--dir',dir,'--source',source).ok)
  run(dir,resolve('node_modules/typescript/bin/tsc'),'--noEmit')
  run(dir,resolve('node_modules/typescript/bin/tsc'),'-p','tsconfig.server.json')
  run(dir,resolve('node_modules/vite/bin/vite.js'),'build','--logLevel','error')
  const socket=createServer().listen(0,'127.0.0.1')
  await once(socket,'listening')
  const PORT=String(socket.address().port)
  await new Promise(done=>socket.close(done))
  const baseURL='http://127.0.0.1:'+PORT
  const child=spawn(process.execPath,['dist/server/platform/node.js'],{cwd:dir,windowsHide:true,
   env:{...process.env,PORT,HOST:'127.0.0.1',APP_URL:baseURL,TENON_SANDBOX:'true',TENON_DATA_DIR:':memory:',DATABASE_URL:''}})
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
   const post=(path,data)=>page.request.post('/api/'+path,{data,headers:{Origin:baseURL,'Idempotency-Key':randomUUID()}})
   assert.equal((await post('auth/register',{name:'Review',email:'review@example.org',password:randomUUID()})).ok(),true)
   const ops=await (await page.request.get('/api/operations')).json()
   for(const [feature,op] of Object.entries(actions)){
     assert.equal(ops.some(x=>x.name===op),features.includes(feature),name+' - '+op)
   }
   for(const [feature,keys] of Object.entries({ai:['tasks','conversations','conversation'],agents:['agents'],billing:['orders','ledger'],support:['tickets'],
     affiliate:['withdrawals'],showcase:['submissions']})){
     for(const key of keys)assert.equal(ops.some(x=>x.name==='my.'+key),features.includes(feature))
   }
   assert.equal((await page.request.get('/api/posts')).ok(),features.includes('content'))
   if(!features.includes('ai'))assert(!(await post('actions/ai.create',{kind:'image',prompt:'不可用'})).ok())
   if(!features.includes('agents'))assert(!(await post('actions/agent.create',{name:'Tool',scopes:['workspace.read']})).ok())
   if(!features.includes('billing'))assert(!(await post('actions/billing.checkout',{planId:'spark'})).ok())
   console.log(name,title,'✓')
  }finally{child.kill();await page.close()}
 }
}finally{await browser.close()}
