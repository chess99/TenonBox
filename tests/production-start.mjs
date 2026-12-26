import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { join, resolve } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { hostEnvironment } from './host-environment.mjs'

// 使用合成的生产环境检查启动顺序。限定本机临时目录，封锁应用对外请求。
const entry = '.output/server/index.mjs'
assert(existsSync(entry), '请先执行 npm run build')
const socket = createServer().listen(0,'127.0.0.1')
await once(socket,'listening')
const port = socket.address().port
await new Promise(resolve => socket.close(resolve))
const origin = 'http://127.0.0.1:' + port
const host = hostEnvironment()
await mkdir('.data',{recursive:true})
const root = await mkdtemp(resolve('.data','production-'))
const file = join(root,'.env.production.local')
const data = join(root,'db')
const args = ['--env-file=' + file]
const migration = (...command) => JSON.parse(execFileSync(process.execPath,
  [...args,'src/platform/backup.ts',...command], {env:host,encoding:'utf8',windowsHide:true}))

async function start() {
  const guard = 'globalThis.fetch = async () => { throw Error("No external requests") }'
  const server = spawn(process.execPath, [...args,'--import','data:text/javascript,'+encodeURIComponent(guard),entry],
    {env:host,stdio:'ignore',windowsHide:true})
  try {
    let state
    for (let attempt = 0; attempt < 100 && server.exitCode === null; attempt++) {
      try {
        const response = await fetch(origin+'/api/state', {signal:AbortSignal.timeout(1000)})
        if (response.ok) { state = await response.json(); break }
      } catch { /* 等待本机进程就绪 */ }
      await wait(100)
    }
    assert.equal(state?.sandbox,false)
    assert.equal(state.user,null)
    assert.equal(state.accountMail,'unavailable')
    assert.equal((await fetch(origin+'/zh/')).status,200)
  } finally {
    if (server.exitCode === null && !server.signalCode) {
      const finished = once(server,'exit')
      server.kill()
      await finished
    }
  }
}

try {
  await writeFile(file, [
    'NODE_ENV=production', 'TENON_SANDBOX=false', 'TENON_DATA_DIR='+data, 'APP_URL=https://app.example.org',
    'NITRO_HOST=127.0.0.1', 'NITRO_PORT='+port, 'ADMIN_EMAIL=admin@example.org',
    'BETTER_AUTH_SECRET='+randomUUID()+randomUUID(),
  ].join('\n'), {mode:0o600})
  const preview = migration('migrate','--dry-run')
  assert.equal(preview.mode,'production')
  assert(preview.pendingMigrations.length > 0)
  assert(!existsSync(join(data,'tenon.sqlite')))
  const installed = migration('migrate')
  assert.deepEqual(installed.pendingMigrations,[])
  assert.equal(installed.appliedNow.length,preview.pendingMigrations.length)
  await start()
  assert.deepEqual(migration('migrate').appliedNow,[])
  await start()
  const status = migration('status')
  assert.equal(status.envMode,'production')
  assert.equal(status.installedTables.users,0)
  assert.deepEqual(status.pendingMigrations,[])
  console.log('Node + SQLite 生产模式通过。预演无写入，迁移可重复，服务可启动和重启，匿名访问未创建用户。')
} finally {
  await rm(root,{recursive:true,force:true,maxRetries:4,retryDelay:120})
}
