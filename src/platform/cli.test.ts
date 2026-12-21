import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, globSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, symlinkSync, writeFileSync, rmSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { dirname, join, matchesGlob, resolve, sep } from 'node:path'
import { test, type TestContext } from 'node:test'
import { migrations } from './db/migrations.ts'
import { operations } from '../domain/index.ts'
import { queries } from '../domain/queries.ts'
import { generatedFiles, starterFiles } from '../contracts/ownership.ts'

function run(...args: string[]) {
  const proc = spawnSync(process.execPath, ['cli/tenonbox.mjs', ...args, '--json'], { encoding: 'utf8', windowsHide: true })
  const value = JSON.parse(proc.stdout)
  assert.equal(proc.status === 0, value.ok)
  return value
}
function temporaryRoot(t: TestContext) {
  const parent = resolve('.data')
  mkdirSync(parent, { recursive: true })
  const root = mkdtempSync(join(parent, 'cli-test-'))
  t.after(() => {
    assert(resolve(root).startsWith(parent + sep + 'cli-test-'))
    rmSync(root, { recursive: true, force: true })
  })
  return root
}

function checkArch(cwd: string) {
  return spawnSync(process.execPath, ['scripts/check-arch.mjs'], { cwd, encoding: 'utf8', windowsHide: true })
}

function projectCommand(cwd: string, ...args: string[]) {
  const env: NodeJS.ProcessEnv = { ...process.env, TEST_POSTGRES_URL: '' }
  delete env.NODE_TEST_CONTEXT
  const result = spawnSync(process.execPath, args, { cwd, env, encoding: 'utf8', windowsHide: true })
  assert.equal(result.status, 0, result.stdout + result.stderr)
  return result.stdout
}

test('生产诊断检查身份签名密钥且永不回显', t => {
  const root = temporaryRoot(t)
  assert(run('create', root, '--preset', 'minimal').ok)
  const signing = crypto.randomUUID() + crypto.randomUUID()
  for (const [value, ok] of [['',false],['short',false],[signing,true]] as const) {
    const result = spawnSync(process.execPath, ['cli/tenonbox.mjs','doctor','--dir',root,'--production','--json'],
      {encoding:'utf8',windowsHide:true,env:{...process.env,BETTER_AUTH_SECRET:value}})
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

test('生成项目停用和重新启用推广后，架构检查和完整单测按开关执行', t => {
  const root = temporaryRoot(t)
  assert.ok(run('create', root, '--preset', 'studio').ok)
  symlinkSync(resolve('node_modules'), join(root, 'node_modules'), 'junction')
  for (const command of ['disable', 'enable']) {
    projectCommand(root, 'cli/tenonbox.mjs', command, 'affiliate')
    projectCommand(root, 'scripts/check-arch.mjs')
    // Enumerate this generated project's files, not the source checkout's test tree.
    const files = globSync('src/**/*.test.ts', { cwd: root }).map(file => resolve(root, file))
    assert.ok(files.length > 0)
    assert.ok(files.every(file => file.startsWith(root + sep) && !file.endsWith(sep + 'cli.test.ts')))
    const report = projectCommand(root, '--import', 'tsx', '--test', '--test-reporter=tap', ...files)
    assert.match(report, /^# fail 0$/m)
    for (const [name, active] of [['停用 affiliate 后', command === 'disable'], ['佣金超提', command === 'enable']] as const) {
      const line = report.split('\n').find(s => s.startsWith('ok ') && s.includes(name))
      assert.ok(line, report)
      assert.equal(line.includes('# SKIP'), !active, line)
    }
    t.diagnostic(command + ' affiliate ' + report.match(/^# (pass|fail|skipped) \d+/gm)?.join(' '))
  }
})

test('架构门禁对齐两套方言的发行表、全部操作和查询', () => {
  const result = checkArch('.')
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout,/7 个模块，\d+ 张表/)
  assert.ok(result.stdout.includes(operations.length + ' 个操作'))
  for (const query of queries) assert.ok(operations.includes(query.meta))
})

test('生成项目能独立检查，拒绝清单漂移、跨层导入和间接引入 Node 驱动', t => {
  const root = temporaryRoot(t)
  assert(run('create', root, '--preset', 'studio').ok)
  const put = (file: string, ...lines: string[]) => writeFileSync(join(root, file), lines.join('\n'))
  const read = (file: string) => readFileSync(join(root, file), 'utf8')
  put('src/ui/ReviewPage.tsx', 'export const ReviewPage = () => <main />')
  put('src/domain/custom.ts', 'export const review = true')
  put('docs/custom.md', '# 本地扩展')
  put('tests/custom.spec.ts', 'export {}')
  for (const dialect of ['sqlite', 'pg']) {
    const file = 'src/platform/db/schema.' + dialect + '.ts'
    put(file, read(file), `export const reviews = ${dialect}Table('reviews', { id: id(), userId: user() })`)
  }
  put('src/domain/index.ts', read('src/domain/index.ts').replace('...community,',
    '...community, operation("user", "review.list", "查看评价", {}, {}, () => []),'))
  put('src/ui/routes.ts', read('src/ui/routes.ts').replace("'/chat':", "'/reviews': 'ai', '/chat':"))
  const clean = checkArch(root)
  assert.equal(clean.status, 0, clean.stderr)
  const baseline = checkArch('.')
  assert.equal(baseline.status, 0, baseline.stderr)
  const counts = baseline.stdout.match(/(\d+) 张表，\d+ 条外键，(\d+) 个操作，(\d+) 个路由入口/)
  assert(counts, baseline.stdout)
  const [tableCount, actionCount, routeCount] = counts.slice(1).map(Number)
  assert.ok(clean.stdout.includes((tableCount + 1) + ' 张表'), clean.stdout)
  assert.ok(clean.stdout.includes((actionCount + 1) + ' 个操作，' + (routeCount + 1) + ' 个路由入口'), clean.stdout)
  const pg = 'src/platform/db/schema.pg.ts'
  const schema = read(pg)
  put(pg, schema.replace("pgTable('reviews', { id: id(), userId: user()", "pgTable('reviews', { id: id()"))
  const manifest = join(root, 'src/contracts/modules.ts')
  const original = readFileSync(manifest, 'utf8')
  writeFileSync(manifest, original.replace("'posts'", "'absent'").replace("'post.list'", "'post.missing'")
    .replace("deps: ['billing']", 'deps: []'))
  const drift = checkArch(root)
  assert.equal(drift.status, 1)
  assert.match(drift.stderr, /SQLite 表 无对应实现 absent/)
  assert.match(drift.stderr, /操作 无对应实现 post\.missing/)
  assert.match(drift.stderr, /方言列 无对应实现 reviews\.user_id/)
  assert.match(drift.stderr, /外键缺少模块依赖.*credit_batches/)
  writeFileSync(manifest, original)
  put(pg, schema)

  put('src/domain/custom.ts', '// import "pg"', 'export type { X } from "../ui/common"',
    'void import("../platform/local.ts")', 'import "drizzle-orm/sqlite-core"', 'import "react/jsx-runtime"')
  put('src/ui/BadPage.tsx', 'import type { X } from "../providers/types"', 'void import("node:fs/promises")')
  put('src/platform/custom.ts', 'export * from "../../cli/modules.mjs"')
  put('src/platform/runtime.worker.server.ts', 'export * from "./roles"')
  put('src/platform/roles.ts', 'void import("./auth.js")')
  put('src/platform/auth.ts', 'import "./roles.ts"', 'void import("pg")')
  put('src/platform/db/runtime.ts', 'import type { X } from "./runtime.node.ts"')
  put('docs/custom.md', '# 本地扩展', 'ghp_' + 'a'.repeat(32))
  rmSync(join(root, 'docs/testing.md'))
  const bad = checkArch(root)
  assert.equal(bad.status, 1)
  for (const location of ['custom.ts:2', 'custom.ts:3', 'custom.ts:4', 'custom.ts:5',
    'custom.ts:1 src 禁止依赖 CLI', 'BadPage.tsx:1', 'BadPage.tsx:2', 'auth.ts:2 Workers', 'runtime.ts:1 Workers',
    'docs/custom.md:2 疑似含有私密凭据', '缺少分发文件 docs/testing.md']) assert.ok(bad.stderr.includes(location), bad.stderr)
  assert.doesNotMatch(bad.stderr, /domain\/custom\.ts:1 |未登记到|a{32}/)
  rmSync(join(root, '.tenonbox.json'))
  assert.match(checkArch(root).stderr, /ReviewPage\.tsx:1 未登记到 cli\/files\.mjs/)
})

test('脚手架清单覆盖代码，升级遇到冲突或路径越界时不写入', t => {
  const root = temporaryRoot(t)
  const target = join(root, 'target')
  const source = join(root, 'source')
  const file = (project: string, name: string) => readFileSync(join(project, name), 'utf8')
  const config = () => JSON.parse(file(target, 'src/product.json'))
  const upgrade = (command: string, ...args: string[]) => run(command, '--dir', target, '--source', source, ...args)
  const created = run('create', source)
  assert(created.ok)
  assert.equal(created.version, JSON.parse(readFileSync('package.json', 'utf8')).version)
  assert.equal(JSON.parse(file(source, 'package.json')).version, created.version)
  for (const name of readdirSync('src', { recursive: true, encoding: 'utf8' })) {
    if (/\.(tsx?|css|json)$/.test(name)) {
      const expected = !['platform/cli.test.ts', 'platform/jobs.test.ts', 'platform/outbox.test.ts', 'platform/acquisition.test.ts', 'routeTree.gen.ts'].includes(name.split(sep).join('/'))
      assert.equal(existsSync(join(source, 'src', name)), expected, '生成清单不符 ' + name)
    }
  }
  writeFileSync(join(source, '.env'), 'DUMMY=test')
  writeFileSync(join(source, 'src/secret.ts'), 'DUMMY=test')
  assert(run('create', target, '--preset', 'minimal', '--source', source, '--dry-run').ok)
  assert(!existsSync(target))
  assert(run('create', target, '--preset', 'minimal', '--source', source).ok)
  assert(!run('create', target).ok)
  assert(!existsSync(join(target, '.env')))
  assert(!existsSync(join(target, 'src/secret.ts')))
  assert.deepEqual(config().features, [])
  for (const key of ['ai', 'showcase', 'affiliate']) {
    assert(run('add', key, '--dir', target).ok)
    assert.deepEqual(config().features, ['billing', key])
    assert(!run('remove', 'billing', '--dir', target).ok)
    assert(run('remove', key, 'billing', '--dir', target).ok)
    assert.deepEqual(config().features, [])
  }
  const edits = { 'index.html': '用户主页', 'src/ui/site.json': '{}', 'README.md': '我的说明', 'public/tenon.svg': '<svg/>' }
  for (const [name, content] of Object.entries(edits)) writeFileSync(join(target, name), content)
  writeFileSync(join(source, 'LICENSE'), '新版许可')
  const check = upgrade('check')
  assert.deepEqual(check.plan.conflicts, [])
  assert.deepEqual(check.plan.starter.sort(), starterFiles.toSorted())
  assert(upgrade('update', '--dry-run').plan.replace.includes('LICENSE'))
  assert.notEqual(file(target, 'LICENSE'), '新版许可')
  const common = 'src/ui/common.tsx'
  const baseline = file(target, common)
  writeFileSync(join(target, common), baseline + '// 本地调整')
  assert.deepEqual(upgrade('check').plan.preserve, [common])
  writeFileSync(join(source, common), baseline + '// 发行调整')
  assert.deepEqual(upgrade('update').plan.conflicts, [common])
  assert.deepEqual(upgrade('upgrade', 'apply').plan.conflicts, [common])
  assert.notEqual(file(target, 'LICENSE'), '新版许可')
  writeFileSync(join(target, common), baseline)
  assert(upgrade('update').ok)
  for (const [name, content] of Object.entries(edits)) assert.equal(file(target, name), content)
  assert.equal(file(target, 'LICENSE'), '新版许可')
  assert.equal(config().preset, 'minimal')
  const link = join(root, 'redirect')
  symlinkSync(target, link, 'junction')
  assert(!run('update', '--dir', link, '--source', source).ok)
})

test('检查四类文件，预演、应用和验证升级，保留品牌和自行添加的源码', t => {
  const root = temporaryRoot(t)
  const dir = join(root, 'target')
  const source = join(root, 'source')
  const read = (name: string) => readFileSync(join(dir, name), 'utf8')
  const write = (name: string, data: string) => writeFileSync(join(dir, name), data)
  const inspect = () => run('inspect', '--dir', dir)
  const upgrade = (...args: string[]) => run('upgrade', ...args, '--dir', dir, '--source', source)
  assert(run('create', source).ok)
  assert(run('create', dir, '--preset', 'minimal').ok)
  const original = read('.tenonbox.json')
  const product = { ...JSON.parse(read('src/product.json')), brand: 'Acorn' }
  write('src/product.json', JSON.stringify(product))
  write('README.md', '# Acorn')
  write('src/ui/Local.tsx', 'export const local = true')
  mkdirSync(join(dir, '.data'))
  write('.data/local.txt', 'local')
  write('next-env.d.ts', 'export {}')
  const { format, ownership, upgradeReady, modules, enabledModules } = inspect()
  assert.equal(format, 3)
  assert.deepEqual([modules, enabledModules], [[], []])
  assert.equal(upgradeReady, true)
  assert.deepEqual(ownership.starter.sort(), starterFiles.toSorted())
  assert.deepEqual(ownership.generated.sort(), generatedFiles.toSorted())
  assert.deepEqual(ownership.user, ['src/ui/Local.tsx'])
  assert.equal(ownership.managed.length, Object.keys(JSON.parse(original).files).length - 2)
  assert.deepEqual([ownership.modifiedManaged, ownership.missingManaged], [[], []])
  const license = read('LICENSE')
  const workflow = read('.github/workflows/verify.yml')
  write('.github/workflows/verify.yml', workflow + '# custom')
  rmSync(join(dir, 'LICENSE'))
  const dirty = inspect()
  assert.equal(dirty.upgradeReady, false)
  assert.deepEqual(dirty.ownership.modifiedManaged, ['.github/workflows/verify.yml'])
  assert.deepEqual(dirty.ownership.missingManaged, ['LICENSE'])
  assert.equal(upgrade('verify').ok, false)
  write('LICENSE', license)
  write('.github/workflows/verify.yml', workflow)
  writeFileSync(join(source, 'LICENSE'), '新许可')
  writeFileSync(join(source, 'README.md'), '新版文档')
  rmSync(join(dir, 'public/social.svg'))
  const report = upgrade('plan')
  assert.equal(report.command, 'upgrade')
  assert.equal(report.subcommand, 'plan')
  assert.equal(report.fromVersion, JSON.parse(original).version)
  assert.equal(report.toVersion, JSON.parse(read('package.json')).version)
  assert.deepEqual(report.summary, { adds: 1, replacements: 1, removals: 0, preserved: 0, starterUntouched: starterFiles.length - 1, conflicts: 0 })
  assert.deepEqual(upgrade('check').plan, report.plan)
  assert.deepEqual(upgrade('apply', '--dry-run').plan, report.plan)
  assert.equal(read('.tenonbox.json'), original)
  assert.equal(read('LICENSE'), license)
  assert(!existsSync(join(dir, 'public/social.svg')))
  assert(upgrade('apply').ok)
  assert.equal(read('LICENSE'), '新许可')
  assert(read('public/social.svg'))
  assert.equal(read('README.md'), '# Acorn')
  assert.equal(read('src/product.json'), JSON.stringify(product))
  assert.equal(read('src/ui/Local.tsx'), 'export const local = true')
  assert(inspect().upgradeReady)
  rmSync(join(dir, 'src/product.json'))
  assert.deepEqual(upgrade('plan').plan.add, ['src/product.json'])
  assert(upgrade('apply').ok)
  assert.deepEqual(JSON.parse(read('src/product.json')).features, [])
  const verified = upgrade('verify')
  assert(verified.ok)
  assert.deepEqual(verified.suggestedCommands, ['npm run check:arch', 'npm test', 'npm run build'])
  assert.equal(checkArch(dir).status, 0)
  write('src/product.json', JSON.stringify({ ...product, features: ['agents'] }))
  assert.match(upgrade('verify').issues.join(), /未安装/)
  write('.tenonbox.json', '{')
  const invalid = spawnSync(process.execPath, ['cli/tenonbox.mjs', 'upgrade', 'verify', '--dir', dir, '--json'], { encoding: 'utf8', windowsHide: true })
  assert.equal(invalid.status, 2)
  assert.equal(JSON.parse(invalid.stdout).ok, false)
})

test('旧版清单升级释放初始文件的指纹，架构检查拒绝新版清单重新接管', t => {
  const root = temporaryRoot(t)
  assert(run('create', root, '--preset', 'minimal').ok)
  const path = join(root, '.tenonbox.json')
  const old = JSON.parse(readFileSync(path, 'utf8'))
  old.format = 1
  for (const name of starterFiles) if (name !== 'src/product.json')
    old.files[name] = createHash('sha256').update('旧版内容').digest('hex')
  writeFileSync(path, JSON.stringify(old))
  writeFileSync(join(root, 'index.html'), '保留主页')
  assert.equal(run('inspect', '--dir', root).upgradeReady, true)
  const apply = run('upgrade', 'apply', '--dir', root)
  assert(apply.ok)
  assert.deepEqual(apply.plan.starter.sort(), starterFiles.toSorted())
  assert.equal(readFileSync(join(root, 'index.html'), 'utf8'), '保留主页')
  const current = JSON.parse(readFileSync(path, 'utf8'))
  assert.equal(current.format, 3)
  for (const name of starterFiles) assert(!Object.hasOwn(current.files, name))
  assert(run('upgrade', 'verify', '--dir', root).ok)
  current.files['README.md'] = old.files['README.md']
  writeFileSync(path, JSON.stringify(current))
  assert.match(checkArch(root).stderr, /多余的文件指纹 README.md/)
  assert(!run('upgrade', 'verify', '--dir', root).ok)
})

test('数据库状态与迁移预演不写入，旧库补列并登记，重复执行不改变记录', async t => {
  const root = temporaryRoot(t)
  const file = join(root, 'tenon.sqlite')
  const env = { ...process.env, DATABASE_URL: '', TENON_SANDBOX: 'true', TENON_DATA_DIR: root }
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
  const legacy = new DatabaseSync(file)
  legacy.exec(`DROP TABLE schema_migrations;
    ALTER TABLE tasks DROP COLUMN progress;
    ALTER TABLE tasks DROP COLUMN next_poll_at;
    ALTER TABLE workspaces DROP COLUMN version;
    ALTER TABLE orders DROP COLUMN stripe_refund_json;
    DROP TABLE redeem_campaign_claims;
    DROP TABLE redeem_claims;
    DROP TABLE redeem_codes;
    DROP TABLE redeem_campaigns;
    CREATE TABLE redeem_codes (
      code TEXT NOT NULL PRIMARY KEY, amount INTEGER NOT NULL, limit_count INTEGER NOT NULL,
      used_count INTEGER NOT NULL, expires_at INTEGER NOT NULL, plan_id TEXT REFERENCES plans(id),
      plan_name TEXT, member_days INTEGER,
      CHECK (limit_count > 0 AND used_count BETWEEN 0 AND limit_count)
    );
    INSERT INTO redeem_codes (code,amount,limit_count,used_count,expires_at) VALUES ('LEGACY',5,1,0,100);
    INSERT INTO users(id,email,name,role,verified,created_at) VALUES ('old-buyer','buyer@example.invalid','旧买家','user',1,1);
    INSERT INTO workspaces VALUES ('old-space','个人','personal','old-buyer',1);
    INSERT INTO workspace_members VALUES ('old-space','old-buyer','owner');
    INSERT INTO orders(id,workspace_id,user_id,plan_id,amount,currency,credits,interval,status,reference,created_at)
      VALUES ('old-order','old-space','old-buyer','spark',900,'USD',100,'once','paid','stripe:pi_old',1);
    INSERT INTO roles VALUES ('r','用户','[]',1,5,42)`)
  legacy.close()
  const bytes = readFileSync(file)
  const status = db('status')
  assert.deepEqual([status.kind, status.mode, status.envMode, status.schemaVersion], ['sqlite', 'sandbox', 'sandbox', 1])
  assert.deepEqual(status.appliedMigrations, [])
  const preview = db('migrate', '--dry-run')
  assert.equal(preview.dryRun, true)
  assert.deepEqual(preview.pendingMigrations, status.pendingMigrations)
  assert.match(preview.pendingMigrations[0].statements[0], /ALTER TABLE workspaces/)
  assert.deepEqual(preview.pendingMigrations[1].statements, [])
  assert.deepEqual(readFileSync(file), bytes)
  assert.deepEqual(readdirSync(root), ['tenon.sqlite'])
  const report = db('migrate')
  assert.deepEqual(report.appliedNow, ids)
  assert.deepEqual(report.pendingMigrations, [])
  const repeat = db('migrate')
  assert.deepEqual(repeat.appliedNow, [])
  assert.deepEqual(repeat.alreadyApplied, report.appliedNow)
  assert.deepEqual(repeat.appliedMigrations, report.appliedMigrations)
  assert.equal(db('status').installedTables.schema_migrations, ids.length)
  const upgraded = new DatabaseSync(file, { readOnly: true })
  try {
    assert(upgraded.prepare("SELECT 1 FROM pragma_table_info('workspaces') WHERE name='version'").get())
    assert.equal(upgraded.prepare("SELECT campaign_id FROM redeem_codes WHERE code='LEGACY'").get()?.campaign_id, null)
    assert.deepEqual({ ...upgraded.prepare("SELECT status, stripe_refund_json FROM orders WHERE id='old-order'").get() },
      { status: 'paid', stripe_refund_json: null })
    assert.equal(upgraded.prepare('SELECT updated_at FROM roles').get()?.updated_at, 42)
  } finally { upgraded.close() }
  const active = new DatabaseSync(file)
  try {
    active.exec("DELETE FROM schema_migrations WHERE id='0002_roles_updated_at'")
    assert.equal(db('status').pendingMigrations[0].id, '0002_roles_updated_at')
    assert.equal(db('migrate', '--dry-run').appliedMigrations.length, ids.length - 1)
  } finally { active.close() }
})

test('生成时解析依赖、拒绝相互冲突的选择和无效数据库', t => {
  const root = temporaryRoot(t)
  const error = run('create', root, '--without', 'billing').error
  for (const key of ['ai', 'affiliate', 'showcase', 'billing']) assert.ok(error.includes(key))
  assert(!run('create', root, '--preset', 'minimal', '--with', 'ai', '--without', 'billing').ok)
  assert(!run('create', root, '--database', 'other').ok)
  assert(!run('remove', 'content', '--dir', root, '--dry-run').ok)
  assert.deepEqual(readdirSync(root), [])
  const result = run('create', root, '--preset', 'minimal', '--with', 'ai', '--database', 'd1')
  assert.deepEqual(result.modules, ['billing', 'ai'])
  assert.equal(result.config.home, '/')
  assert.equal(JSON.parse(readFileSync(join(root, '.tenonbox.json'), 'utf8')).database, 'd1')
})

test('最小项目加装模块后可补齐旧账户，移除后的快照默认保护历史表并支持重新安装恢复', t => {
  const root = temporaryRoot(t)
  assert(run('create', root, '--preset', 'minimal').ok)
  const env = { ...process.env, DATABASE_URL: '', TENON_SANDBOX: 'true', TENON_BACKUP_PASSWORD: crypto.randomUUID(),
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
  const add = () => assert(run('add', 'affiliate', '--dir', root, '--source', '.').ok)
  add()
  for (const size of ['0', '1001', '1.5', 'abc']) assert.equal(db('reconcile', '--batch-size', size).ok, false)
  const idle = { ok: true, command: 'reconcile', billingSeeded: false, referralsBackfilled: 0, remainingReferrals: 0 }
  assert.deepEqual(db('reconcile', '--dry-run', '--batch-size', '1'),
    { ...idle, billingSeeded: true, remainingReferrals: 1, dryRun: true })
  const untouched = open()
  assert.equal(untouched.prepare("SELECT name FROM sqlite_schema WHERE name IN ('plans','referrals')").get(), undefined)
  untouched.close()
  assert.deepEqual(db('reconcile', '--batch-size', '1'), { ...idle, billingSeeded: true, referralsBackfilled: 1 })
  assert.deepEqual(db('reconcile'), idle)
  const before = open()
  const referral = before.prepare('SELECT * FROM referrals').get()
  before.close()
  assert(run('remove', 'affiliate', 'billing', '--dir', root).ok)
  const info = db('inspect')
  assert.deepEqual([info.kind, info.mode, info.envMode, info.schemaVersion], ['sqlite', 'sandbox', 'sandbox', 1])
  assert.deepEqual(info.retainedTables.plans, { module: 'billing', rows: 3 })
  assert.deepEqual(info.retainedTables.referrals, { module: 'affiliate', rows: 1 })
  assert.deepEqual(info.unmanagedTables, { 'local"notes': 1 })
  const full = db('backup', 'all.tenon')
  assert.equal(full.scope, 'all')
  assert.equal(full.retainedTables.plans, 3)
  assert.equal(full.retainedTables.referrals, 1)
  assert.deepEqual(full.unmanagedTables, ['local"notes'])
  assert.deepEqual(db('verify', 'all.tenon').retainedTables, full.retainedTables)
  const partial = db('backup', 'core.tenon', '--scope', 'installed')
  assert.equal(partial.scope, 'installed')
  assert.deepEqual(partial.retainedTables, {})
  assert.deepEqual(partial.skippedRetainedTables.sort(), Object.keys(info.retainedTables).sort())
  assert.equal(db('verify', 'core.tenon').scope, 'installed')
  env.TENON_DATA_DIR = join(root, '.data', 'partial')
  assert.match(db('restore', 'all.tenon').error, /billing: plans.*affiliate: referrals.*--skip-retained/)
  assert.equal(db('inspect').installedTables.users, 0)
  assert.deepEqual(db('restore', 'all.tenon', '--skip-retained', '--preserve-agents').skippedRetainedTables,
    ['plans', 'referrals'])
  assert.equal(db('inspect').installedTables.users, 1)
  add()
  assert.equal(db('reconcile').billingSeeded, true)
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

test('开关保留安装范围，离线移除和恢复文章模块保留原库与历史记录', t => {
  const root = temporaryRoot(t)
  const file = (name: string) => join(root, name)
  const read = (name: string) => readFileSync(file(name), 'utf8')
  const modify = (command: string, ...args: string[]) => run(command, 'content', '--dir', root, ...args)
  const journal = 'src/ui/Journal.tsx'
  assert(run('create', root, '--preset', 'content', '--without', 'billing,showcase').ok)
  const original = read(journal)
  const manifest = read('.tenonbox.json')
  const boot = () => {
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', `
      import { sqliteStore } from './src/platform/local.ts'
      const db = await sqliteStore('.data')
      await db.close()
    `], { cwd: root, encoding: 'utf8', windowsHide: true })
    assert.equal(result.status, 0, result.stderr)
  }
  const open = () => new DatabaseSync(file('.data/tenon.sqlite'))
  boot()
  const db = open()
  db.exec(`INSERT INTO users (id,name,email,role,verified,created_at) VALUES ('u','作者','user@example.org','admin',1,1);
    INSERT INTO posts (id,user_id,slug,title,body,created_at,updated_at) VALUES ('p','u','first','标题','历史内容',1,1);
    INSERT INTO post_works (id,user_id,slug,head,version,created_at,updated_at) VALUES ('draft','u','draft',1,1,1,1);
    INSERT INTO post_revisions (id,post_id,seq,user_id,title,body,images_json,created_at)
      VALUES ('r','draft',1,'u','草稿','保留草稿','["img"]',1);
    INSERT INTO post_images (id,post_id,user_id,size,digest,created_at) VALUES ('img','draft','u',24,'fixture',1)`)
  db.close()
  function history() {
    boot()
    const store = open()
    try {
      assert.equal(store.prepare('SELECT body FROM posts').get()?.body, '历史内容')
      assert.equal(store.prepare("SELECT body FROM post_revisions WHERE post_id='draft'").get()?.body, '保留草稿')
      assert.equal(store.prepare("SELECT digest FROM post_images WHERE post_id='draft'").get()?.digest, 'fixture')
    } finally { store.close() }
  }
  assert(modify('disable', '--dry-run').ok)
  assert.deepEqual(JSON.parse(read('src/product.json')).features, ['content'])
  assert.deepEqual(modify('disable').config.features, [])
  assert.equal(read(journal), original)
  assert.equal(read('.tenonbox.json'), manifest)
  assert.match(read('src/platform/db/schema.sqlite.ts'), /sqliteTable\('posts'/)
  assert.ok(JSON.parse(read('package.json')).dependencies['react-markdown'])
  assert.equal(checkArch(root).status, 0)
  history()
  assert(modify('enable', '--dry-run').ok)
  assert.deepEqual(JSON.parse(read('src/product.json')).features, [])
  assert.deepEqual(modify('enable').config.features, ['content'])
  assert(modify('remove', '--dry-run').plan.remove.includes(journal))
  assert(existsSync(file(journal)))
  writeFileSync(file(journal), original + '// 定制页面')
  assert(modify('remove').plan.conflicts.includes(journal))
  assert.deepEqual(JSON.parse(read('src/product.json')).features, ['content'])
  writeFileSync(file(journal), original)
  const removed = spawnSync(process.execPath, ['cli/tenonbox.mjs', 'remove', 'content', '--json'],
    { cwd: root, encoding: 'utf8', windowsHide: true })
  assert.equal(removed.status, 0, removed.stdout)
  assert.deepEqual(JSON.parse(removed.stdout).retainedTables, ['posts', 'post_works', 'post_revisions', 'post_images', 'post_categories'])
  assert(!existsSync(file(journal)))
  assert.ok(JSON.parse(read('package.json')).dependencies['react-markdown'])
  assert.ok(JSON.parse(read('package-lock.json')).packages['node_modules/react-markdown'])
  assert(!read('src/platform/db/schema.sqlite.ts').includes("sqliteTable('posts'"))
  assert.match(modify('enable').error, /add .*--source/)
  assert.equal(checkArch(root).status, 0)
  const upgrade = run('check', '--dir', root, '--source', '.')
  assert(upgrade.ok)
  assert.deepEqual(upgrade.plan.add, [])
  assert.deepEqual(upgrade.plan.replace, [])
  history()
  writeFileSync(file(journal), '定制内容')
  assert.match(checkArch(root).stderr, /裁剪后仍有分发文件残留/)
  assert(modify('add', '--source', '.').plan.conflicts.includes(journal))
  rmSync(file(journal))
  assert(modify('add', '--source', '.', '--dry-run').plan.add.includes(journal))
  assert(!existsSync(file(journal)))
  assert(modify('add', '--source', '.').ok)
  assert.equal(read(journal), original)
  assert.ok(JSON.parse(read('package.json')).dependencies['react-markdown'])
  assert.equal(checkArch(root).status, 0)
  history()
})

test('生成项目按框架和数据库装配 CI，更新、加装和移除保持指纹一致', t => {
  const root = temporaryRoot(t)
  for (const old of ['vite', 'next']) {
    const dir = join(root, old)
    assert.equal(run('create', dir, '--framework', old).ok, false)
    assert.equal(existsSync(dir), false)
  }
  const framework = 'start'
  for (const database of ['sqlite', 'pg', 'd1']) {
    const dir = join(root, framework + '-' + database)
    assert.ok(run('create', dir, '--preset', 'minimal', '--framework', framework, '--database', database).ok)
    const workflow = () => readFileSync(join(dir, '.github/workflows/verify.yml'), 'utf8')
    const ci = workflow()
    for (const step of ['actions/checkout@v4', 'actions/setup-node@v4', "node-version: '22.22.0'", 'cache: npm',
      'npm ci', 'npm run check:arch', 'npm test', 'npm run build', 'npx playwright install --with-deps chromium',
      'npm run test:e2e']) assert.ok(ci.includes(step), step)
    for (const pg of ['services:', 'postgres:17-alpine', 'TEST_POSTGRES_URL:']) assert.equal(ci.includes(pg), database === 'pg')
    assert.equal(ci.includes('npm run build:worker'), database === 'd1')
    assert.equal(ci.includes('--config .output-worker/server/wrangler.json'), database === 'd1')
    assert.ok(!ci.includes('docker build'))
    assert.ok(!ci.includes('adapters/'))
    for (const old of ['adapters', 'index.html', 'scripts/dev.ts', 'src/platform/worker.ts'])
      assert.ok(!existsSync(join(dir, old)), old)
    assert.deepEqual(globSync('**/package-lock.json', { cwd: dir }), ['package-lock.json'])
    for (const file of ['src/platform/cli.test.ts', 'tests/presets.mjs', 'tests/matrix.mjs', 'tests/acceptance.mjs', 'tests/upgrade-history.mjs', 'tests/worker-payments.mjs', 'tests/start-gate.mjs'])
      assert.ok(!existsSync(join(dir, file)))
    const check = () => {
      const report = run('check', '--dir', dir, '--source', '.')
      assert.ok(report.ok)
      assert.deepEqual({ ...report.plan, starter: report.plan.starter.sort() },
        { add: [], replace: [], remove: [], preserve: [], starter: starterFiles.toSorted(), conflicts: [] })
      assert.equal(workflow(), ci)
    }
    check()
    if (database === 'd1') {
      const routes = ['blog.index', 'blog.$slug', 'cases', 'pricing', 'showcase']
      const checkRoutes = (installed: boolean) => {
        for (const route of routes) assert.equal(existsSync(join(dir, 'src/routes', route + '.tsx')), installed)
        assert(existsSync(join(dir, 'src/routes/index.tsx')))
        check()
      }
      checkRoutes(false)
      assert.ok(run('add', 'content,showcase', '--dir', dir, '--source', '.').ok)
      checkRoutes(true)
      assert.ok(run('remove', 'content,showcase,billing', '--dir', dir).ok)
      checkRoutes(false)
    }
    if (database === 'sqlite') {
      writeFileSync(join(dir, 'src/ui/ReviewPage.tsx'), 'export const ReviewPage = () => <main />')
      const result = checkArch(dir)
      assert.equal(result.status, 0, result.stderr)
      assert.ok(run('add', 'billing,affiliate', '--dir', dir, '--source', '.').ok)
      check()
      assert.ok(run('remove', 'affiliate,billing', '--dir', dir).ok)
      assert.ok(run('update', '--dir', dir, '--source', '.').ok)
      check()
    }
  }
})

test('升级旧布局只清理未定制的受管文件，冲突时整批暂停', t => {
  const root = temporaryRoot(t)
  assert.ok(run('create', root, '--framework', 'start').ok)
  const path = join(root, '.tenonbox.json')
  const original = JSON.parse(readFileSync(path, 'utf8'))
  original.format = 2
  const paths = ['adapters/start/package-lock.json', 'adapters/start/src/meta.ts', 'src/domain/domain.test.ts', 'tests/workbench.spec.ts', 'src/platform/cli.test.ts', 'tests/matrix.mjs']
  const content = '// 旧版测试'
  for (const name of paths) {
    mkdirSync(dirname(join(root, name)), { recursive: true })
    writeFileSync(join(root, name), content)
    original.files[name] = createHash('sha256').update(content).digest('hex')
  }
  writeFileSync(join(root, 'adapters/start/own.ts'), '// 自定义入口')
  writeFileSync(path, JSON.stringify(original))
  const update = (...args: string[]) => run('update', '--dir', root, '--source', '.', ...args)
  assert.deepEqual(update('--dry-run').plan.remove.sort(), paths.toSorted())
  const custom = join(root, paths[0])
  writeFileSync(custom, '// 定制测试')
  assert.deepEqual(update().plan.conflicts, [paths[0]])
  for (const name of paths) assert.ok(existsSync(join(root, name)))
  writeFileSync(custom, content)
  assert.ok(update().ok)
  for (const name of paths) assert.ok(!existsSync(join(root, name)))
  assert.equal(readFileSync(join(root, 'adapters/start/own.ts'), 'utf8'), '// 自定义入口')
  assert.deepEqual(update('--dry-run').plan.remove, [])
  assert.equal(checkArch(root).status, 0)
})

test('品牌首页预设仅选已登记区块，无效输入不会创建项目', t => {
  const root = temporaryRoot(t)
  for (const preset of ['launch', 'directory']) {
    const target = join(root, preset)
    assert(run('create', target, '--preset', preset, '--brand', 'Field Notes', '--brand-zh', '野外手记', '--blocks', 'faq,workflow').ok)
    const config = JSON.parse(readFileSync(join(target, 'src/product.json'), 'utf8'))
    assert.equal(config.home, '/welcome')
    assert.equal(config.brand, 'Field Notes')
    assert.equal(config.brandZh, '野外手记')
    const readme = readFileSync(join(target, 'README.md'), 'utf8')
    assert.ok(readme.includes('src="./public/tenon.svg"'))
    assert.ok(readme.includes('>Field Notes 野外手记</h1>'))
    assert.match(readFileSync(join(target, 'public/tenon.svg'), 'utf8'), />F<\/text>/)
    assert.match(readFileSync(join(target, 'public/social.svg'), 'utf8'), />Field Notes<\/text>/)
    assert.ok(!existsSync(join(target, 'index.html')), '标题由服务端页面按产品配置生成')
    assert.deepEqual(config.blocks, ['faq', 'workflow'])
    assert.equal(config.features.includes('showcase'), preset === 'directory')
    assert(run('upgrade', 'verify', '--dir', target).ok)
  }
  for (const value of ['faq,faq', 'wrong']) {
    const target = join(root, 'invalid')
    assert.equal(run('create', target, '--preset', 'launch', '--blocks', value).ok, false)
    assert(!existsSync(target))
  }
})
