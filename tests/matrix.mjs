// 指定 TEST_POSTGRES_URL 时，必须指向可丢弃且尚无应用表的 PostgreSQL 数据库。
// 每一项都用新进程，先等待就绪，再通过 HTTP 做相同的验收。
import {spawn,spawnSync} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {once} from 'node:events'
import {setTimeout as delay} from 'node:timers/promises'
import {createServer} from 'node:net'
import {existsSync} from 'node:fs'
import {Pool} from 'pg'

async function port() {
  const server=createServer()
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const n=server.address().port
  await new Promise(resolve=>server.close(resolve))
  return String(n)
}

async function run(target) {
  const dir='.data/accept-'+randomUUID()
  const worker=target==='d1'
  const url=target==='pg'?process.env.TEST_POSTGRES_URL:target==='mysql'?process.env.TEST_MYSQL_URL:''
  if(target==='mysql'){
    if(!url || !['127.0.0.1','localhost'].includes(new URL(url).hostname))throw new Error('需要本地空白测试数据库 TEST_MYSQL_URL')
    const {createConnection}=await import('mysql2/promise')
    const con=await createConnection({uri:url,serverPublicKey:process.env.MYSQL_SERVER_PUBLIC_KEY})
    try {
      const [rows]=await con.query('SHOW TABLES')
      if(rows.length)throw new Error('MySQL 测试数据库必须为空')
    } finally {await con.end()}
  }
  if(target==='pg') {
    if(!url) throw new Error('需要提供空白测试数据库 TEST_POSTGRES_URL')
    const pool=new Pool({connectionString:url})
    try {
      const result=await pool.query("SELECT to_regclass('tenon_state') AS existing")
      if(result.rows[0].existing) throw new Error('测试数据库已存在应用数据')
    } finally {await pool.end()}
  }
  const PORT=await port()
  const APP_URL='http://127.0.0.1:'+PORT
  const env={...process.env,HOST:'127.0.0.1',PORT,APP_URL,TENON_DATA_DIR:dir,DATABASE_URL:url,
    TENON_SANDBOX:'true',WRANGLER_SEND_METRICS:'false',CI:'true'}
  for(const key of ['RESEND_API_KEY','EMAIL_FROM','ADMIN_EMAIL','TEST_POSTGRES_URL','TEST_MYSQL_URL','STRIPE_SECRET_KEY','OPENAI_API_KEY','TURSO_DATABASE_URL']) delete env[key]
  const cmd=worker?['node_modules/wrangler/bin/wrangler.js','dev','--local','--ip','127.0.0.1','--port',PORT,
    '--inspector-port',await port(),'--persist-to',dir,'--var','TENON_SANDBOX:true',
    '--var','APP_URL:'+APP_URL,'--show-interactive-dev-session=false']:['dist/server/platform/node.js']
  const child=spawn(process.execPath,cmd,{env,windowsHide:true,stdio:['ignore','inherit','inherit'],detached:process.platform!=='win32'})
  try {
    let ready=false
    for(let i=0;i<120;i++) {
      if(child.exitCode!==null)throw new Error('服务启动失败 '+child.exitCode)
      try {
        const res=await fetch(APP_URL+'/api/state',{signal:AbortSignal.timeout(1500)})
        if(res.ok && (await res.json()).sandbox===true){ready=true;break}
      }catch{}
      await delay(350)
    }
    if(!ready)throw new Error('服务未在预期时间内就绪')
    const checks=spawn(process.execPath,['--test','tests/acceptance.mjs'],{
      env:{...env,TENON_TEST_URL:APP_URL},windowsHide:true,stdio:'inherit'
    })
    const [status]=await once(checks,'exit')
    if(status!==0)throw new Error(target+' 验收失败')
  }finally{
    if(child.exitCode===null){
      if(process.platform==='win32')spawnSync('taskkill',['/T','/PID',String(child.pid),'/F'],{windowsHide:true,stdio:'ignore'})
      else process.kill(-child.pid,'SIGTERM')
    }
  }
}

if(!existsSync('dist/server/platform/node.js'))throw new Error('请先运行 npm run build')
const targets=process.argv.slice(2)
for(const name of targets.length?targets:['sqlite','d1']){
  if(!['d1','pg','mysql','sqlite'].includes(name))throw new Error('未知测试环境 '+name)
  console.log('\nTenonBox · '+name)
  await run(name)
}
