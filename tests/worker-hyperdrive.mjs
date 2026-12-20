// Built worker + local Hyperdrive binding + a dedicated loopback PostgreSQL database.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync, readdirSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { resolve, join } from 'node:path'
import { Pool } from 'pg'
import { openPostgres } from '../src/platform/db/runtime.pg.ts'
const url = new URL(process.env.TEST_HYPERDRIVE_URL || 'about:blank')
assert(['postgres:', 'postgresql:'].includes(url.protocol) && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) &&
  /^\/tenon_gate_[a-z\d_]+$/.test(url.pathname), '需要专用的回环测试库 tenon_gate_*')
const pool = new Pool({ connectionString:url.href, connectionTimeoutMillis:5000 })
const server = resolve('.output-worker/server'), config=JSON.parse(readFileSync(join(server,'wrangler.json'),'utf8'))
const modules=[config.main,...readdirSync(server,{recursive:true}).filter(s=>!s.startsWith('.')&&s.endsWith('.mjs')&&s!==config.main)]
  .map(s=>({type:'ESModule',path:join(server,s),contents:readFileSync(join(server,s),'utf8')}))
const {Miniflare,convertV4MiniflareOptions}=createRequire(import.meta.resolve('wrangler'))('miniflare')
const site='http://127.0.0.1', testAuthSecret=randomUUID()+randomUUID()
function worker() {
  return new Miniflare(convertV4MiniflareOptions({modulesRoot:server,modules,host:'127.0.0.1',cf:false,
    compatibilityDate:config.compatibility_date,compatibilityFlags:config.compatibility_flags,
    hyperdrives:{HYPERDRIVE:url.href},bindings:{BETTER_AUTH_SECRET:testAuthSecret,TENON_SANDBOX:'true',APP_URL:site},
    outboundService:async () => new Response('external service not part of test',{status:503})}))
}
let mf
try {
  const { rows } = await pool.query("SELECT tablename FROM pg_tables WHERE schemaname = current_schema()")
  assert.equal(rows.length,0,'必须是未初始化的测试库')
  await openPostgres(pool,'sandbox')
  mf=worker(); await mf.ready
  const registered = await mf.dispatchFetch(site+'/api/auth/register',{method:'POST',headers:{origin:site,'content-type':'application/json'},
    body:JSON.stringify({name:'Local gate',email:'gate@example.invalid',password:randomUUID()})})
  assert.equal(registered.status,200,await registered.clone().text())
  const cookie=registered.headers.get('set-cookie').split(';')[0]
  const account=(await registered.json()).user.id
  assert.equal((await pool.query("SELECT id FROM users WHERE email=$1",['gate@example.invalid'])).rows[0].id,account)
  await mf.dispose(); mf=worker(); await mf.ready
  const state=await mf.dispatchFetch(site+'/api/state',{headers:{cookie}})
  assert.equal(state.status,200); assert.equal((await state.json()).user.id,account)
  assert.match(await (await mf.dispatchFetch(site+'/zh/')).text(), /hreflang/i)
  console.log('本地 workerd → Hyperdrive → PostgreSQL 写入、Worker 重启后读取及双语 SSR 通过')
} finally { if(mf)await mf.dispose(); await pool.end() }
