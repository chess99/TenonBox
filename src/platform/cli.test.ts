import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, symlinkSync, writeFileSync, rmSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import { test, type TestContext } from 'node:test'
import { operations } from '../domain/index.ts'
import { queries } from '../domain/queries.ts'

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

test('架构门禁对齐两套方言的 34 张表、全部操作和查询', () => {
  const result = checkArch('.')
  assert.equal(result.status, 0, result.stderr)
  assert.ok(result.stdout.includes('7 个模块，34 张表'))
  assert.ok(result.stdout.includes(operations.length + ' 个操作'))
  for (const query of queries) assert.ok(operations.includes(query.meta))
})

test('生成项目能独立检查，拒绝清单漂移、跨层导入和间接引入 Node 驱动', t => {
  const root = temporaryRoot(t)
  assert(run('create', root, '--preset', 'minimal').ok)
  const clean = checkArch(root)
  assert.equal(clean.status, 0, clean.stderr)
  const manifest = join(root, 'cli/modules.mjs')
  const original = readFileSync(manifest, 'utf8')
  writeFileSync(manifest, original.replace("'posts'", "'absent'").replace("'post.list'", "'post.missing'")
    .replace("deps: ['billing']", 'deps: []'))
  const drift = checkArch(root)
  assert.equal(drift.status, 1)
  assert.match(drift.stderr, /SQLite 表 未声明 posts/)
  assert.match(drift.stderr, /操作 未声明 post\.list/)
  assert.match(drift.stderr, /外键缺少模块依赖.*credit_batches/)
  writeFileSync(manifest, original)

  const put = (file: string, ...lines: string[]) => writeFileSync(join(root, file), lines.join('\n'))
  put('src/domain/domain.test.ts', '// import "pg"', 'export type { X } from "../ui/common"',
    'void import("../platform/local.ts")', 'import "drizzle-orm/sqlite-core"', 'import "react/jsx-runtime"')
  put('src/ui/Chat.tsx', 'import type { X } from "../providers/types"', 'void import("node:fs/promises")')
  put('src/platform/worker.ts', 'export * from "./roles"')
  put('src/platform/roles.ts', 'void import("./auth.js")')
  put('src/platform/auth.ts', 'import "./roles.ts"', 'void import("mysql2/promise")')
  put('src/platform/db/runtime.ts', 'import type { X } from "./runtime.node.ts"')
  put('docs/unlisted.md', 'test', Buffer.from('73686970616e79', 'hex').toString().toUpperCase())
  rmSync(join(root, 'docs/testing.md'))
  const bad = checkArch(root)
  assert.equal(bad.status, 1)
  for (const location of ['domain.test.ts:2', 'domain.test.ts:3', 'domain.test.ts:4', 'domain.test.ts:5',
    'Chat.tsx:1', 'Chat.tsx:2', 'auth.ts:2 Workers', 'runtime.ts:1 Workers', 'docs/unlisted.md:1 未登记',
    'docs/unlisted.md:2 命中', '缺少分发文件 docs/testing.md']) assert.ok(bad.stderr.includes(location), bad.stderr)
  assert.ok(!bad.stderr.includes('domain.test.ts:1 '))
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
    if (/\.(tsx?|css|json)$/.test(name)) assert(existsSync(join(source, 'src', name)), '生成清单遗漏 ' + name)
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
  writeFileSync(join(target, 'index.html'), '用户主页')
  writeFileSync(join(source, 'LICENSE'), '新版许可')
  assert(upgrade('check').plan.preserve.includes('index.html'))
  assert(upgrade('update', '--dry-run').plan.replace.includes('LICENSE'))
  assert.notEqual(file(target, 'LICENSE'), '新版许可')
  writeFileSync(join(source, 'index.html'), '新版主页')
  assert(!upgrade('update').ok)
  assert.equal(file(target, 'index.html'), '用户主页')
  assert.notEqual(file(target, 'LICENSE'), '新版许可')
  writeFileSync(join(target, 'index.html'), '新版主页')
  assert(upgrade('update').ok)
  assert.equal(file(target, 'LICENSE'), '新版许可')
  assert.equal(config().preset, 'minimal')
  const link = join(root, 'redirect')
  symlinkSync(target, link, 'junction')
  assert(!run('update', '--dir', link, '--source', source).ok)
})
