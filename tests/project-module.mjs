// 发行源回归：项目只修改六个自有入口，验证契约、授权、数据库和升级流程。
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const source = fileURLToPath(new URL('..', import.meta.url))
const directory = join(source, '.data')
mkdirSync(directory, { recursive: true })
const parent = realpathSync(directory)
const root = mkdtempSync(join(parent, 'project-reviews-'))
const path = name => join(root, name)
const read = name => readFileSync(path(name), 'utf8')
const load = name => import(pathToFileURL(path(name)).href)
const node = (cwd, ...args) => execFileSync(process.execPath, args, { cwd, encoding: 'utf8', windowsHide: true })
const cli = (...args) => JSON.parse(node(source, 'cli/tenonbox.mjs', ...args, '--json'))

const files = {
  'src/contracts/project.ts': `import type { ModuleSpec } from './modules.ts'

export const projectModules: Record<string, Pick<ModuleSpec,
  'tables' | 'operations' | 'platformActions' | 'routes' | 'deps'> & { version: number }> = {
  reviews: {
    version: 1, deps: [], routes: [], tables: ['reviews'],
    operations: ['review.submit', 'review.mine', 'review.list'],
  },
}
`,
  'src/domain/project.ts': `import type { TenonModule } from './module.ts'
import type { DomainState } from './model.ts'
import { operation, str } from './operation.ts'

type Review = { id: string; userId: string; body: string; createdAt: number }
export function reviews(state: DomainState) {
  return (state as DomainState & { reviews?: Review[] }).reviews ??= []
}

export const projectDomain: TenonModule[] = [{
  name: 'reviews',
  actions: [operation('user', 'review.submit', '提交评价', {body: str(200)}, {}, (state, ctx, {body}) => {
    const id = crypto.randomUUID()
    reviews(state).push({id, userId: ctx.user.id, body, createdAt: ctx.now})
    return {id}
  })],
  queries: [
    operation('user', 'review.mine', '读取自己的评价', {}, {}, () => ({}), {read: true}),
    operation('admin', 'review.list', '读取全部评价', {}, {}, () => ({}), {read: true}),
  ],
}]
`,
  'src/platform/project.ts': `import type { ModuleStore } from './module.ts'
import { reviews } from '../domain/project.ts'
import { sql } from 'drizzle-orm'

export const projectStores: ModuleStore[] = [{
  name: 'reviews',
  bind(s, unit) { unit.append('reviews', () => reviews(s.domain)) },
  reports: ['review.mine', 'review.list'],
  async query(repo, name, _raw, _now, userId) {
    const where = name === 'review.mine' ? sql\`WHERE user_id=\${userId}\` : sql\`\`
    return {items: await repo.list('reviews', sql\`\${where} ORDER BY created_at, id LIMIT 20\`, sql\`id,body\`)}
  },
}]
`,
  'src/platform/db/project.sqlite.ts': `import { created, id, ownership, table, text } from './columns.sqlite.ts'
import { users, workspaces } from './core.sqlite.ts'

const { workspace, user } = ownership(users, workspaces)
export const reviews = table('reviews', {
  id: id(), workspaceId: workspace(), userId: user(), body: text('body').notNull(), createdAt: created(),
})
`,
  'src/ui/project.ts': `import { createElement } from 'react'
import { Star } from 'lucide-react'
import type { InstalledUi } from './module.ts'

export const projectUi: InstalledUi[] = [{
  feature: 'reviews', routes: [],
  menu: [['content', 'reviews', '评价', 'Reviews', Star]],
  Panel: () => createElement('h2', null, 'Reviews'),
}]
`,
}
const pg = 'src/platform/db/project.pg.ts'
const starters = [...Object.keys(files), pg]

async function exercise() {
  const { fixture, other } = await load('src/platform/fixtures.ts')
  const { backup, verify, restore, snapshot, inspectDbTables } = await load('src/platform/backup.ts')
  const { sqliteStore } = await load('src/platform/local.ts')
  const { db, register, execute } = await fixture()
  const clean = await sqliteStore(':memory:')
  try {
    const admin = await register(), member = await register(other)
    const request = async (route, input, headers) => {
      const response = await execute(route, input, headers)
      assert.equal(response.status, 200, route + ' ' + response.status)
      return response.json()
    }
    const operation = (await request('openapi.json')).paths['/api/actions/review.submit'].post
    assert.equal(operation['x-role'], 'user')
    assert.equal(operation.requestBody.content['application/json'].schema.properties.body.maxLength, 200)
    assert.equal((await execute('actions/review.submit', { body: 'anonymous' })).status, 401)
    assert.equal((await execute('actions/review.list', {}, member.headers)).status, 403)
    assert.equal((await execute('actions/review.submit', { body: 'x'.repeat(201) }, member.headers)).status, 400)
    const { id: agentId, token } = await request('actions/agent.create',
      { name: 'Reviews', scopes: ['review.submit', 'review.mine'] }, member.headers)
    const agent = { authorization: 'Bearer ' + token }
    const scopes = ['review.mine', 'review.submit']
    assert.deepEqual((await request('operations', undefined, agent)).map(op => op.name).sort(), scopes)
    const rpc = async (method, params = {}) =>
      (await request('mcp', { jsonrpc: '2.0', id: 1, method, params }, agent)).result
    assert.deepEqual((await rpc('tools/list')).tools.map(tool => tool.name).sort(), scopes)
    assert.equal((await execute('actions/review.list', {}, agent)).status, 403)
    const input = { body: '结构清晰，方便查找。' }
    const submit = headers => request('actions/review.submit', input, headers)
    assert.equal((await submit({ ...agent, 'x-preview': 'true' })).preview, true)
    assert.deepEqual((await snapshot(db)).reviews, [])
    const replay = { ...agent, 'idempotency-key': randomUUID() }
    const { id } = await submit(replay)
    assert.deepEqual(await submit(replay), { id })
    assert.equal((await execute('actions/review.submit', { body: 'changed' }, replay)).status, 409)
    const result = { items: [{ id, body: input.body }] }
    assert.deepEqual(await request('actions/review.mine', {}, admin.headers), { items: [] })
    assert.deepEqual(await request('actions/review.list', {}, admin.headers), result)
    assert.deepEqual((await rpc('tools/call', { name: 'review.mine', arguments: {} })).structuredContent, result)
    const state = await snapshot(db)
    assert.equal(state.reviews.length, 1)
    assert.equal(state.reviews[0].user_id, member.user.id)
    assert.equal(state.reviews[0].workspace_id, state.workspaces.find(w => w.owner_user_id === member.user.id).id)
    assert(state.schema_migrations.some(m => m.id === 'reviews.v1'))
    const audit = state.audit_logs.filter(row => row.operation === 'review.submit' && row.status === 'succeeded')
    assert.equal(audit.length, 1)
    assert.equal(audit[0].agent_id, agentId)
    assert.equal(audit[0].target_id, id)
    assert(!JSON.stringify(audit).includes(input.body))
    const report = await inspectDbTables(db)
    assert.equal(report.installedTables.reviews, 1)
    assert(!Object.hasOwn(report.unmanagedTables, 'reviews'))
    const password = randomUUID()
    const bytes = await backup(db, password)
    assert(!bytes.includes(input.body))
    const archive = verify(bytes, password)
    await restore(clean, archive, true)
    const restored = await snapshot(clean)
    assert.deepEqual(restored.reviews, state.reviews)
    assert.equal(restored.identity_sessions.length, 0)
    assert(restored.agent_tokens.find(row => row.id === agentId).revoked_at)
  } finally {
    await db.close()
    await clean.close()
  }
}

try {
  const created = cli('create', root, '--preset', 'studio')
  assert(created.ok)
  const manifest = JSON.parse(read('.tenonbox.json'))
  for (const file of starters) {
    assert(existsSync(path(file)), '缺少项目扩展入口 ' + file)
    assert(!Object.hasOwn(manifest.files, file), '项目入口不应由发行源接管 ' + file)
  }
  for (const [file, contents] of Object.entries(files)) writeFileSync(path(file), contents)
  node(root, 'scripts/generate-schema.mjs')
  assert.match(read(pg), /from '\.\/columns\.pg\.ts'/)
  assert.match(read(pg), /table\('reviews'/)
  node(root, 'scripts/check-arch.mjs')
  node(root, 'scripts/generate-routes.mjs')
  node(root, join(source, 'node_modules/typescript/bin/tsc'), '--noEmit')
  node(root, '--test', '--test-name-pattern=两种方言', 'src/platform/db/schema.test.ts')
  await exercise()
  const before = starters.map(read)
  const upgrade = (...args) => cli('upgrade', ...args, '--dir', root)
  const plan = upgrade('check').plan
  assert.deepEqual(plan.conflicts, [])
  for (const file of starters) assert(plan.starter.includes(file))
  assert(upgrade('apply').ok)
  assert(upgrade('verify').ok)
  assert.deepEqual(starters.map(read), before)
  console.log('项目模块验证通过，已核对自有表、双向权限、审计、幂等、OpenAPI、MCP、备份恢复和升级。')
} finally {
  const target = realpathSync(root)
  assert.equal(dirname(target), parent)
  assert(basename(target).startsWith('project-reviews-'))
  rmSync(target, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 })
}
