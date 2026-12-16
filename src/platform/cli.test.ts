import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, symlinkSync, writeFileSync, rmSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import { test } from 'node:test'

function run(...args: string[]) {
  const proc = spawnSync(process.execPath, ['cli/tenonbox.mjs', ...args, '--json'], { encoding: 'utf8', windowsHide: true })
  const value = JSON.parse(proc.stdout)
  assert.equal(proc.status === 0, value.ok)
  return value
}
test('脚手架清单覆盖代码，升级遇到冲突或路径越界时不写入', t => {
  const parent = resolve('.data')
  mkdirSync(parent, { recursive: true })
  const root = mkdtempSync(join(parent, 'cli-test-'))
  t.after(() => {
    assert(resolve(root).startsWith(parent + sep + 'cli-test-'))
    rmSync(root, { recursive: true, force: true })
  })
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
  assert(run('add', 'ai', '--dir', target).ok)
  assert.deepEqual(config().features, ['billing', 'ai'])
  assert(!run('remove', 'billing', '--dir', target).ok)
  assert(run('remove', 'ai', 'billing', '--dir', target).ok)
  assert.deepEqual(config().features, [])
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
