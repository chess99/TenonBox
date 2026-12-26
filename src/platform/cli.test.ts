import { hostEnvironment } from '../../tests/host-environment.mjs'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, globSync, mkdirSync, mkdtempSync, readFileSync, renameSync, symlinkSync, writeFileSync, rmSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { dirname, join, matchesGlob, resolve, sep } from 'node:path'
import { test, type TestContext } from 'node:test'
import { migrations } from './db/migrations.ts'
import { operations } from '../domain/index.ts'
import { queries } from '../domain/queries.ts'
import { copyApp } from '../../tests/copy-app.mjs'
import { validateInitialCatalog } from '../modules/billing/contracts/catalog.ts'
import { validateProduct, product } from '../product.ts'

function temporaryRoot(t: TestContext) {
  const parent = resolve('.data')
  mkdirSync(parent, { recursive: true })
  const root = mkdtempSync(join(parent, 'app-test-'))
  t.after(() => {
    assert(resolve(root).startsWith(parent + sep + 'app-test-'))
    rmSync(root, { recursive: true, force: true })
  })
  return root
}

function checkArch(cwd: string) {
  return spawnSync(process.execPath, ['scripts/check-arch.mjs'], { cwd, encoding: 'utf8', windowsHide: true })
}

function projectCommand(cwd: string, ...args: string[]) {
  const env: NodeJS.ProcessEnv = hostEnvironment()
  const result = spawnSync(process.execPath, args, { cwd, env, encoding: 'utf8', windowsHide: true })
  assert.equal(result.status, 0, result.stdout + result.stderr)
  return result.stdout
}

test('生产诊断检查身份签名密钥且永不回显', () => {
  const signing = crypto.randomUUID() + crypto.randomUUID()
  for (const [value, ok] of [['',false],['short',false],[signing,true]] as const) {
    const result = spawnSync(process.execPath, ['scripts/doctor.mjs','--production','--json'],
      {encoding:'utf8',windowsHide:true,env:{...hostEnvironment(),BETTER_AUTH_SECRET:value}})
    const checked = JSON.parse(result.stdout)
    assert.equal(checked.checks.find((item:{name:string}) => item.name.includes('BETTER_AUTH_SECRET'))?.ok,ok)
    assert(!result.stdout.includes(signing)); assert(!result.stderr.includes(signing))
  }
})

test('Docker 构建上下文独立通过类型检查、服务端编译和前端打包', t => {
  const root = temporaryRoot(t)
  const rules = readFileSync('.dockerignore', 'utf8').split(/\r?\n/).map(s => s.trim())
    .filter(s => s && !s.startsWith('#')).map(s => ({
      include: s.startsWith('!'), pattern: s.replace(/^!/, '').replace(/\/$/, '/**'),
    }))
  for (const path of globSync(['*', 'src/**/*', 'public/**/*', 'scripts/**/*'], { withFileTypes: true })) {
    if (!path.isFile()) continue
    const file = join(path.parentPath, path.name)
    if (!rules.findLast(r => matchesGlob(file, r.pattern))?.include) continue
    assert.doesNotMatch(file, /\.(test|spec)\./)
    const dest = join(root, file)
    mkdirSync(dirname(dest), { recursive: true })
    copyFileSync(file, dest)
  }
  for (const dir of ['cli', 'adapters', 'tests']) assert.ok(!existsSync(join(root, dir)))
  symlinkSync(resolve('node_modules'), join(root, 'node_modules'), 'junction')
  projectCommand(root, 'node_modules/vite/bin/vite.js', 'build')
  projectCommand(root, 'node_modules/typescript/bin/tsc', '--noEmit')
  projectCommand(root, 'scripts/check-bundle.mjs', 'Start', '.output/public')
  assert.ok(existsSync(join(root, '.output/server/index.mjs')), '镜像必须运行 Nitro 生成的 Node 服务')
})

function application(t: TestContext, features?: string[]): string {
  const root = temporaryRoot(t)
  copyApp(root)
  if (features) configure(root, features)
  return root
}

function configure(root: string, features: string[]) {
  writeFileSync(join(root,'src/product.json'), JSON.stringify({brand:'Field Notes',brandZh:'野外手记',features}))
}

test('产品配置校验功能依赖、品牌、收款与站内路径', () => {
  assert.doesNotThrow(() => validateProduct({ ...product, features: ['billing', 'ai'] }))
  assert.throws(() => validateProduct({ ...product, features: ['ai'] }), /ai 依赖 billing/)
  assert.throws(() => validateProduct({ ...product, features: ['billing', 'billing'] }), /不重复/)
  assert.throws(() => validateProduct({ ...product, features: ['unknown'] }), /有效/)
  assert.throws(() => validateProduct({ ...product, brand: ' ' }), /品牌/)
  assert.throws(() => validateProduct({ ...product, supportEmail: 'bad@example.org?cc=other' }), /邮箱/)
  assert.throws(() => validateProduct({ ...product, lifetime:{id:'BAD_ID',name:'A',price:100} }), /买断/)
  assert.throws(() => validateProduct({ ...product, paymentChannels:['unknown'] }), /收款/)
  assert.throws(() => validateProduct({ ...product, lifetime:{id:'submission',name:'A',price:100} }), /买断/)
  for (const fields of [{cnyPrice:0},{cnyPrice:1.5},{cnyPrice:2,cnyRegular:1},{cnyRegular:2}])
    assert.throws(() => validateProduct({...product,features:['billing'],lifetime:{id:'pro',name:'PRO',price:100,...fields}}), /买断/)
  for (const path of ['/api/auth/login','/zh/admin','/_serverFn/test','/ja//pricing','https://elsewhere.invalid','/new?key=1'])
    assert.throws(() => validateProduct({ ...product, externalApp:{home:['/',path],pricing:['/p','/p'],terms:['/t','/t'],privacy:['/q','/q']} }), /路径/)
  assert.throws(() => validateProduct({ ...product, externalApp:{home:['//outside','/'],pricing:[],terms:[],privacy:[]} }), /路径/)
})

test('新站商品和赠点在构建前校验，空目录或零赠点仍可用', () => {
  const plan = {id:'studio-pro',name:'Pro',interval:'month',credits:70,price:1200}
  const defaults = {signupCredits:0,signupDays:30}
  assert.doesNotThrow(() => validateInitialCatalog([],defaults))
  assert.doesNotThrow(() => validateInitialCatalog([plan],defaults))
  assert.throws(() => validateInitialCatalog([plan,plan],defaults),/重复/)
  for (const change of [{id:'submission'}, {id:'constructor'}, {id:'UPPER'}, {price:0},
    {credits:-1}, {cnyPrice:1.4}, {name:' '}, {interval:'bad'}]) {
    assert.throws(() => validateInitialCatalog([{...plan,...change}],defaults),/商品/)
  }
  assert.throws(() => validateInitialCatalog([],{...defaults,signupDays:0}),/有效天数/)
})

test('关闭全部业务后首页仍可用，接口、默认价格和索引随功能开关变化', async t => {
  const root = application(t)
  configure(root, [])
  const result = checkArch(root)
  assert.equal(result.status, 0, result.stderr)
  projectCommand(root, '--input-type=module', '-e', `
    import assert from 'node:assert/strict'
    import { fixture, origin, checkDisabled } from './src/platform/fixtures.ts'
    import { createApi } from './src/platform/api.ts'
    import { pageInfo } from './src/platform/seo.ts'
    import { modules } from './src/contracts/modules.ts'
    for (const [feature, spec] of Object.entries(modules)) await checkDisabled(feature, spec.operations[0])
    const { db, execute, register } = await fixture()
    const env = {TENON_SANDBOX:'true'}
    const home = await pageInfo(new URL('/zh/',origin), db, env)
    assert.equal(home.route, '/')
    assert(home.heading.includes('野外手记'))
    const api = createApi(db, env)
    const sitemap = await (await api(new Request(origin+'/sitemap.xml'))).text()
    for (const path of ['/create','/pricing','/blog','/showcase']) assert(!sitemap.includes(origin+path))
    const { headers } = await register()
    for (const auth of [{}, headers]) {
      const {data} = await (await execute('state',undefined,auth)).json()
      for (const key of ['costs','affiliate','signupCredits','submissionPrice']) assert(!Object.hasOwn(data,key), key)
      for (const key of ['plans','balance','orders','ledger','tasks','conversations','tickets','showcase','submissions','withdrawals','referralCode']) {
        assert(!Object.hasOwn(data,key),key)
        assert(!Object.hasOwn(data.hasMore,key),key)
      }
      const session = await (await execute('state',undefined,auth)).json()
      assert.deepEqual(session.providers,{})
      assert(!Object.hasOwn(session,'agents'))
    }
    assert(!Object.hasOwn((await (await execute('state',undefined,headers)).json()).data.admin, 'plans'))
    const schema = await (await execute('openapi.json')).json()
    for (const spec of Object.values(modules)) for (const op of spec.operations) assert(!schema.paths['/api/actions/'+op])
    await db.close()
  `)
})

test('架构门禁对齐两套方言的数据表、全部操作和查询', () => {
  const result = checkArch('.')
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout,/\d+ 个模块，\d+ 张表/)
  assert.ok(result.stdout.includes(operations.length + ' 个操作'))
  for (const query of queries) assert.ok(operations.includes(query.meta))
})

test('可以直接新增或改名源码和文档，仍检查跨层导入、驱动、凭据和契约', t => {
  const root = application(t)
  mkdirSync(join(root,'docs'))
  const put = (file: string, ...lines: string[]) => writeFileSync(join(root, file), lines.join('\n'))
  const read = (file: string) => readFileSync(join(root, file), 'utf8')
  put('src/ui/ReviewPage.tsx', 'export const ReviewPage = () => <main />')
  put('src/domain/custom.ts', 'export const review = true')
  put('package.json', JSON.stringify({ ...JSON.parse(read('package.json')), version:'1.2.3-custom' }))
  put('docs/notes.md', '# 本地扩展')
  renameSync(join(root, 'docs/notes.md'), join(root, 'docs/custom.md'))
  put('tests/custom.spec.ts', 'export {}')
  put('src/contracts/modules.ts', read('src/contracts/modules.ts').replace("'tenon_meta'", "'reviews', 'tenon_meta'").replace("'system.signup'", "'review.list', 'system.signup'"))
  for (const dialect of ['sqlite', 'pg']) {
    const file = 'src/platform/db/core.' + dialect + '.ts'
    put(file, read(file),
      `export const reviews = table('reviews', { id: id(), userId: text('user_id').notNull() })`)
  }
  put('src/domain/index.ts', read('src/domain/index.ts').replace('...community,',
    '...community, operation("user", "review.list", "查看评价", {}, {}, () => []),'))
  const clean = checkArch(root)
  assert.equal(clean.status, 0, clean.stderr)
  const baseline = checkArch('.')
  assert.equal(baseline.status, 0, baseline.stderr)
  const counts = baseline.stdout.match(/(\d+) 张表，\d+ 条外键，(\d+) 个操作，(\d+) 个路由入口/)
  assert(counts, baseline.stdout)
  const [tableCount, actionCount, routeCount] = counts.slice(1).map(Number)
  assert.ok(clean.stdout.includes((tableCount + 1) + ' 张表'), clean.stdout)
  assert.ok(clean.stdout.includes((actionCount + 1) + ' 个操作，' + routeCount + ' 个路由入口'), clean.stdout)
  const pg = 'src/platform/db/core.pg.ts'
  const schema = read(pg)
  put(pg, schema.replace("table('reviews', { id: id(), userId: text('user_id').notNull()", "table('reviews', { id: id()"))
  const manifest = join(root, 'src/contracts/modules.ts')
  const original = readFileSync(manifest, 'utf8')
  // 保持声明的模块依赖不变，单独破坏声明的表、操作、PG 列以及外键归属。
  writeFileSync(manifest, original.replace("'posts'", "'absent'").replace("'post.list'", "'post.missing'")
    .replace("'tasks', 'task_holds'", "'tasks'").replace("'post_works'", "'post_works','task_holds'"))
  const drift = checkArch(root)
  assert.equal(drift.status, 1)
  assert.match(drift.stderr, /SQLite 表 无对应实现 absent/)
  assert.match(drift.stderr, /操作 无对应实现 post\.missing/)
  assert.match(drift.stderr, /db:generate/)
  assert.match(drift.stderr, /方言列 无对应实现 reviews\.user_id/)
  assert.match(drift.stderr, /外键缺少模块依赖.*credit_batches/)
  writeFileSync(manifest, original)
  put(pg, schema)

  put('src/domain/custom.ts', '// import "pg"', 'export type { X } from "../ui/common"',
    'void import("../platform/local.ts")', 'import "drizzle-orm/sqlite-core"', 'import "react/jsx-runtime"')
  put('src/ui/BadPage.tsx', 'import type { X } from "../providers/types"', 'void import("node:fs/promises")')
  put('src/platform/custom.ts', 'export * from "../../cli/site-status.mjs"')
  put('src/platform/runtime.worker.server.ts', 'export * from "./roles"')
  put('src/platform/roles.ts', 'void import("./auth.js")')
  put('src/platform/auth.ts', 'import "./roles.ts"', 'void import("pg")')
  put('src/platform/db/runtime.ts', 'import type { X } from "./runtime.node.ts"')
  put('docs/custom.md', '# 本地扩展', 'ghp_' + 'a'.repeat(32))
  const bad = checkArch(root)
  assert.equal(bad.status, 1)
  for (const location of ['custom.ts:2', 'custom.ts:3', 'custom.ts:4', 'custom.ts:5',
    'custom.ts:1 src 禁止依赖 CLI', 'BadPage.tsx:1', 'BadPage.tsx:2', 'auth.ts:2 Workers', 'runtime.ts:1 Workers',
    'docs/custom.md:2 疑似含有私密凭据']) assert.ok(bad.stderr.includes(location), bad.stderr)
  assert.doesNotMatch(bad.stderr, /domain\/custom\.ts:1 |a{32}/)
})

test('模块依赖检查同时覆盖静态和动态导入，计费不得反向依赖创作模块', t => {
  const root = application(t)
  const manifest = join(root, 'src/contracts/modules.ts')
  const original = readFileSync(manifest, 'utf8')
  writeFileSync(manifest, original.replace("deps: ['billing']", 'deps: []'))
  const incomplete = checkArch(root)
  assert.equal(incomplete.status, 1)
  assert.match(incomplete.stderr, /ai 未声明对 billing 的模块依赖/)
  writeFileSync(manifest, original)
  const billing = join(root, 'src/modules/billing/domain.ts')
  writeFileSync(billing, readFileSync(billing,'utf8') +
    '\nimport "../ai/domain.ts"\nvoid import("../ai/domain/generation.ts")\n')
  const reverse = checkArch(root)
  assert.equal(reverse.status, 1)
  assert.match(reverse.stderr, /billing 未声明对 ai 的模块依赖 \.\.\/ai\/domain\.ts/)
  assert.match(reverse.stderr, /billing 未声明对 ai 的模块依赖 \.\.\/ai\/domain\/generation\.ts/)
})

test('模块内新增源码同样检查契约与服务端边界', t => {
  const root = application(t)
  const put = (file: string, ...lines: string[]) => {
    const path = join(root, file)
    mkdirSync(dirname(path), {recursive:true})
    writeFileSync(path, lines.join('\n'))
  }
  // 项目内可以补充模块契约。AI 依赖计费，两者都可以使用核心契约。
  put('src/modules/billing/contracts/quote.ts', 'export type Quote = { amount:number }')
  put('src/modules/ai/contracts/usage.ts',
    'export type { Quote } from "../../billing/contracts/quote.ts"',
    'export { configuredOrigin } from "../../../contracts/site-origin.ts"')
  const valid = checkArch(root)
  assert.equal(valid.status, 0, valid.stderr)

  put('src/modules/ai/contracts/private.ts',
    'export type User = import("../../../domain/model.ts").User',
    'export * from "../platform/chat-stream.ts"',
    'void import("node:fs")')
  put('src/modules/billing/contracts/reverse.ts', 'import type { Quote } from "../../ai/contracts/usage.ts"')
  put('src/modules/ai/domain/leak.ts', 'import "../providers/models.ts"', 'void import("../ui/Creator.tsx")')
  put('src/modules/ai/ui/leak.ts', 'import "../platform/chat-stream.ts"')
  const bad = checkArch(root)
  assert.equal(bad.status, 1)
  for (const reason of [
    'billing 未声明对 ai 的模块依赖 ../../ai/contracts/usage.ts',
    'domain/leak.ts:1 领域层禁止依赖', 'domain/leak.ts:2 领域层禁止依赖',
    'ui/leak.ts:1 前端层禁止依赖',
    ...[1,2,3].map(line => 'contracts/private.ts:' + line + ' 契约层只能依赖其他契约'),
  ]) assert.ok(bad.stderr.includes(reason), reason + '\n' + bad.stderr)
})

test('数据库状态与迁移预演不写入，按模块登记，重复执行不改变记录', async t => {
  const root = temporaryRoot(t)
  const file = join(root, 'tenon.sqlite')
  const env = { ...hostEnvironment(), DATABASE_URL: '', TENON_SANDBOX: 'true', TENON_DATA_DIR: root }
  function db(...args: string[]) {
    const proc = spawnSync(process.execPath, ['src/platform/backup.ts', ...args], { env, encoding: 'utf8', windowsHide: true })
    assert.equal(proc.status, 0, proc.stderr)
    return JSON.parse(proc.stdout)
  }
  assert.deepEqual(db('status').installedTables, {})
  const ids = migrations.map(m => m.id)
  assert.equal(db('migrate', '--dry-run').pendingMigrations.length, ids.length)
  assert(!existsSync(file))
  assert.equal(db('migrate').appliedNow.length, ids.length)
  const status = db('status')
  assert.deepEqual([status.kind, status.mode, status.envMode, status.schemaVersion], ['sqlite', 'sandbox', 'sandbox', 2])
  assert.equal(status.installedTables.schema_migrations, ids.length)
  assert.deepEqual(status.pendingMigrations, [])
  assert.deepEqual(db('migrate').appliedNow, [])
  const active = new DatabaseSync(file)
  active.prepare('DELETE FROM schema_migrations WHERE id=?').run(ids[0])
  active.close()
  const bytes = readFileSync(file)
  assert.equal(db('migrate','--dry-run').pendingMigrations[0].id, ids[0])
  assert.deepEqual(readFileSync(file), bytes)
  assert.deepEqual(db('migrate').appliedNow,[ids[0]])
})

test('启用推广后可分批补齐旧账户，停用后备份恢复仍包含全部数据', t => {
  const root = application(t, [])
  const env = { ...hostEnvironment(), DATABASE_URL: '', TENON_SANDBOX: 'true', TENON_BACKUP_PASSWORD: crypto.randomUUID(),
    TENON_DATA_DIR: join(root, '.data', 'source') }
  function db(...args: string[]) {
    const result = spawnSync(process.execPath, ['src/platform/backup.ts', ...args], {
      cwd: root, env, encoding: 'utf8', windowsHide: true,
    })
    const report = JSON.parse(result.stdout || result.stderr.split('\n').find(line => line.startsWith('{')) || 'null')
    assert.ok(report, result.stderr)
    assert.equal(report.ok, result.status === 0)
    return report
  }
  const open = () => new DatabaseSync(join(env.TENON_DATA_DIR, 'tenon.sqlite'))
  assert.equal(db('inspect').installedTables.users, 0)
  const source = open()
  source.exec(`INSERT INTO users (id,email,name,role,verified,created_at) VALUES ('u','u@example.org','用户','user',1,1);
    INSERT INTO workspaces (id,name,kind,owner_user_id,created_at) VALUES ('w','个人','personal','u',1);
    INSERT INTO workspace_members VALUES ('w','u','owner');
    CREATE TABLE "local""notes" (note TEXT);
    INSERT INTO "local""notes" VALUES ('私有记录')`)
  source.close()
  configure(root, ['billing', 'affiliate'])
  for (const size of ['0', '1001', '1.5', 'abc']) assert.equal(db('reconcile', '--batch-size', size).ok, false)
  const idle = { ok: true, command: 'reconcile', billingSeeded: false, referralsBackfilled: 0, remainingReferrals: 0 }
  assert.deepEqual(db('reconcile', '--dry-run', '--batch-size', '1'),
    { ...idle, billingSeeded: true, remainingReferrals: 1, dryRun: true })
  const untouched = open()
  for (const name of ['plans','referrals']) assert.equal(untouched.prepare('SELECT count(*) AS n FROM '+name).get()?.n, 0)
  untouched.close()
  assert.deepEqual(db('reconcile', '--batch-size', '1'), { ...idle, billingSeeded: true, referralsBackfilled: 1 })
  assert.deepEqual(db('reconcile'), idle)
  const before = open()
  const referral = before.prepare('SELECT * FROM referrals').get()
  before.close()
  configure(root, [])
  const info = db('inspect')
  assert.equal(info.installedTables.plans, 3)
  assert.equal(info.installedTables.referrals, 1)
  assert.deepEqual(info.unmanagedTables, { 'local"notes': 1 })
  const full = db('backup', 'all.tenon')
  assert.deepEqual(full.unmanagedTables, ['local"notes'])
  assert.equal(db('verify','all.tenon').ok, true)
  configure(root, ['billing','affiliate'])
  env.TENON_DATA_DIR = join(root, '.data', 'restored')
  assert.deepEqual(db('restore', 'all.tenon').skippedRetainedTables, [])
  const restored = open()
  try {
    assert.deepEqual(restored.prepare('SELECT * FROM referrals').get(), referral)
    assert.equal(restored.prepare('SELECT COUNT(*) AS n FROM plans WHERE enabled=1').get()?.n, 3)
    for (let i = 1; i <= 6; i++) {
      const id = 'u' + i
      restored.prepare("INSERT INTO users (id,email,name,role,verified,created_at) VALUES (?,?,?,'user',1,2)")
        .run(id, id + '@example.org', id)
      restored.prepare("INSERT INTO workspaces (id,name,kind,owner_user_id,created_at) VALUES (?,?,'personal',?,2)")
        .run(id, id, id)
      restored.prepare("INSERT INTO workspace_members VALUES (?,?,'owner')").run(id, id)
    }
  } finally { restored.close() }
  assert.deepEqual(db('reconcile', '--batch-size', '2'), { ...idle, referralsBackfilled: 2, remainingReferrals: 4 })
  assert.deepEqual(db('reconcile', '--drain', '--batch-size', '2', '--dry-run'),
    { ...idle, remainingReferrals: 4, dryRun: true })
  assert.deepEqual(db('reconcile', '--batch-size', '2', '--drain'), { ...idle, referralsBackfilled: 4 })
  assert.deepEqual(db('reconcile', '--drain'), idle)
  const complete = open()
  try {
    assert.equal(complete.prepare('SELECT COUNT(*) AS n FROM referrals').get()?.n, 7)
    assert.equal(complete.prepare("SELECT 1 FROM app_config WHERE key='module:affiliate:cursor'").get(), undefined)
  } finally { complete.close() }
})
