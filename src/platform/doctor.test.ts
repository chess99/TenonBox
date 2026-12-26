import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import test from 'node:test'
import { copyApp } from '../../tests/copy-app.mjs'
import { hostEnvironment } from '../../tests/host-environment.mjs'

test('沙盒子进程仅接收本机运行所需的系统变量', () => {
  assert.deepEqual(hostEnvironment({
    Path:'local', TMP:'temp', NITRO_HOST:'wrong', DATABASE_URL:'x', TURSO_DATABASE_URL:'x', NODE_OPTIONS:'x',
    GITHUB_CLIENT_SECRET:'x', ADMIN_EMAIL:'x', BETTER_AUTH_URL:'x', TENON_DATA_DIR:'x', TURSO_AUTH_TOKEN:'x',
  }), {Path:'local',TMP:'temp'})
})

test('区分 Node、Worker 的生产持久化、凭据与公开绑定，不回显配置值', t => {
  const parent = resolve('.data')
  mkdirSync(parent, {recursive:true})
  const cwd = mkdtempSync(join(parent,'doctor-'))
  t.after(() => {
    assert(resolve(cwd).startsWith(parent + sep + 'doctor-'))
    rmSync(cwd,{recursive:true,force:true})
  })
  copyApp(cwd)
  writeFileSync(join(cwd,'src/product.json'),JSON.stringify({brand:'Test',brandZh:'示例',features:['billing']}))
  const secret = randomUUID() + randomUUID()
  const env = {
    ...hostEnvironment(), APP_URL:'https://app.example.org', ADMIN_EMAIL:'admin@example.org', BETTER_AUTH_SECRET:secret,
    RESEND_API_KEY:secret, EMAIL_FROM:'team@example.org', STRIPE_SECRET_KEY:secret, STRIPE_WEBHOOK_SECRET:secret,
  }
  const check = (target:string, patch:Record<string,string>={}, expected=0) => {
    const run = spawnSync(process.execPath, ['scripts/doctor.mjs','--target',target,'--production','--json'],
      {cwd,env:{...env,...patch},encoding:'utf8',windowsHide:true})
    assert(!run.stdout.includes(secret) && !run.stderr.includes(secret))
    assert.equal(run.status,expected,run.stdout+run.stderr)
    const result = JSON.parse(run.stdout)
    assert.equal(result.ok,expected===0)
    return result
  }
  const d1 = [{ binding:'DB', database_id:randomUUID() }]
  const hyperdrive = [{binding:'HYPERDRIVE',id:randomUUID().replaceAll('-','')}]
  const config = (bindings: object) => writeFileSync(join(cwd,'wrangler.jsonc'),
    '// "database_id": "' + d1[0].database_id + '"\n' + JSON.stringify({
      compatibility_flags:['nodejs_compat'], triggers:{crons:['* * * * *']}, ...bindings,
    }))
  config({d1_databases:d1})
  check('node',{},2)
  assert.equal(check('node',{TENON_DATA_DIR:'./data'}).database,'sqlite')
  const database = {DATABASE_URL:'postgresql://db.invalid/app'}
  assert.equal(check('node',database).database,'postgres')
  check('node',{...database,TURSO_DATABASE_URL:'libsql://db.invalid'},2)
  check('node',{...database,STRIPE_SECRET_KEY:'sk_test_'+secret},2)
  check('node',{...database,GOOGLE_CLIENT_ID:'only'},2)
  assert.equal(check('worker').database,'d1')
  config({hyperdrive,send_email:[{name:'EMAIL'}]})
  assert.equal(check('worker',{EMAIL_PROVIDER:'cloudflare',RESEND_API_KEY:''}).database,'hyperdrive')
  config({d1_databases:d1,hyperdrive})
  check('worker',{},2)
  config({d1_databases:[{...d1[0],binding:'OTHER'}]})
  check('worker',database,2)
  config({d1_databases:[{...d1[0],database_id:'00000000-0000-0000-0000-000000000000'}]})
  check('worker',{TENON_DATA_DIR:'local'},2)
  config({d1_databases:d1,vars:{BETTER_AUTH_SECRET:secret}})
  check('worker',{},2)
  config({d1_databases:d1,triggers:{crons:[]}})
  check('worker',{},2)
  writeFileSync(join(cwd,'wrangler.jsonc'),'{'+secret+'}')
  check('worker',{},1)
  check('unknown',{},1)
})
