// 在隔离副本直接添加评价业务，验证双语路由、授权、检索与数据库迁移。
import { copyApp } from './copy-app.mjs'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { sql } from 'drizzle-orm'
import { execFileSync, spawnSync } from 'node:child_process'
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

const files = {
  'src/contracts/project.json': JSON.stringify({
    reviews: {
      version: 3, deps: ['support'], routes: ['/reviews'], tables: ['reviews'],
      publicPages:[{path:'/reviews',title:['评价','Reviews'],description:['全部公开评价','Published reviews']}],
      delegations:[{operation:'review.list',section:'reviews',label:['读取全部评价','Read all reviews']}],
      lists:['review.list'],
      operations: ['review.submit', 'review.mine', 'review.list'],
    },
  }),
  'src/domain/project.ts': `import type { TenonModule } from './module.ts'
import type { DomainState } from './model.ts'
import { bool, operation, str } from './operation.ts'
import { page } from './query.ts'

type Review = { id: string; userId: string; body: string; createdAt: number }
export type ProjectState = { reviews?: Review[] }
export function reviews(state: DomainState) {
  return state.reviews ??= []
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
    operation('admin', 'review.list', '读取全部评价', {}, {...page, pinned:bool}, (_s,_ctx,args) => args, {read: true}),
  ],
}]
`,
  'src/platform/project.ts': `import type { ModuleStore } from './module.ts'
import { reviews } from '../domain/project.ts'
import { list } from './db/search-types.ts'
import { sql } from 'drizzle-orm'

export const projectStores: ModuleStore[] = [{
  name: 'reviews',
  bind(s, unit) { unit.append('reviews', () => reviews(s.domain)) },
  search: {
    accountFields: () => sql\`, (SELECT CAST(COUNT(*) AS INTEGER) FROM reviews WHERE user_id=users.id) AS review_count\`,
    lists: {
      'review.list': ({filter}) => list('reviews', sql\`id,body,pinned\`, ['body'], {
        where: filter.pinned ? sql\`pinned=TRUE\` : undefined,
      }),
    },
  },
  queries: {
    async 'review.mine'({q, userId}) {
      return {items: await q.repo.list('reviews', sql\`WHERE user_id=\${userId} ORDER BY created_at, id LIMIT 20\`, sql\`id,body,pinned\`)}
    },
  },
}]
`,
  'src/platform/db/project.sqlite.ts': `export * from './reviews/feedback.sqlite.ts'\n`,
  'src/platform/db/project.migrations.ts': `import type { ProjectMigration } from './migrations.ts'
export const projectMigrations: readonly ProjectMigration[] = [
  {
    module:'reviews', to:2,
    before:{reviews:['id','workspace_id','user_id','message','created_at']},
    sql:['ALTER TABLE reviews RENAME COLUMN message TO body',
      'ALTER TABLE reviews ADD COLUMN summary text',
      'UPDATE reviews SET summary = substr(body, 1, 20)'],
  },
  {
    module:'reviews', to:3,
    before:{reviews:['id','workspace_id','user_id','body','created_at','summary']},
    sql:[{sqlite:'ALTER TABLE reviews ADD COLUMN pinned integer NOT NULL DEFAULT 0',
          postgres:'ALTER TABLE reviews ADD COLUMN pinned boolean NOT NULL DEFAULT false'}],
  },
]
`,
  'src/ui/project.ts': `import { createElement } from 'react'
import { Star } from 'lucide-react'
import type { InstalledUi } from './module.ts'
import { AdminList, projectList } from './AdminList.tsx'

export const projectUi: InstalledUi[] = [{
  feature: 'reviews', navigation:[[0,'/reviews','评价','Reviews']],
  menu: [['content', 'reviews', '评价', 'Reviews', Star]],
  Panel: () => createElement(AdminList<{id:string; body:string}>, {
    operation:projectList('review.list'), filters:{pinned:true}, placeholder:'Search reviews',
    render: rows => rows.map(row => createElement('p',{key:row.id},row.body)),
  }),
}]
`,
}
const nested = 'src/platform/db/reviews/feedback.sqlite.ts'
const schema = `import { created, id, flag, ownership, table, text } from '../columns.sqlite.ts'
import { users, workspaces } from '../core.sqlite.ts'

const { workspace, user } = ownership(users, workspaces)
export const reviews = table('reviews', {
  id: id(), workspaceId: workspace(), userId: user(), body: text('body').notNull(), createdAt: created(),
  summary: text('summary'), pinned: flag('pinned').default(false),
})
`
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
    const result = { items: [{ id, body: input.body, pinned: false }] }
    assert.deepEqual(await request('actions/review.mine', {}, admin.headers), { items: [] })
    assert.deepEqual(await request('actions/review.list', {}, admin.headers), {...result,total:1})
    assert.deepEqual(await request('actions/review.list', {pinned:true}, admin.headers), {items:[],total:0})
    const account = async (action, userId, headers) => {
      const page = await request('actions/' + action, {userId}, headers)
      assert.equal(page.total, 1)
      return page.items[0]
    }
    assert.equal((await account('admin.accounts', member.user.id, admin.headers)).reviewCount, 1)
    assert.equal((await account('admin.accounts', admin.user.id, admin.headers)).reviewCount, 0)
    assert(!Object.hasOwn(await account('admin.users', member.user.id, admin.headers), 'reviewCount'))
    const reader = await request('actions/agent.create', {name:'Accounts', scopes:['admin.accounts']}, admin.headers)
    const machine = {authorization:'Bearer ' + reader.token}
    assert(!Object.hasOwn(await account('admin.accounts', member.user.id, machine), 'reviewCount'))
    assert.equal((await execute('actions/admin.accounts', {}, member.headers)).status, 403)
    const role = await request('actions/role.save', {name:'Reviewers', scopes:['review.list']}, admin.headers)
    const revision = await request('actions/role.assign', {...role,userId:member.user.id,assigned:true}, admin.headers)
    assert.equal((await request('actions/review.list',{query:'查找'},member.headers)).total,1)
    assert.equal((await execute('actions/admin.accounts', {}, member.headers)).status, 403)
    assert.equal((await request('actions/review.list',{query:'absent'},member.headers)).total,0)
    assert.equal((await execute('actions/review.list', {}, agent)).status,403)
    await request('actions/role.assign', {...revision,userId:member.user.id,assigned:false}, admin.headers)
    assert.equal((await execute('actions/review.list', {}, member.headers)).status,403)
    const { pageInfo } = await load('src/platform/seo.ts')
    for (const [path, title] of [['/reviews','Reviews'],['/zh/reviews','评价']]) {
      const page = await pageInfo(new URL(path,'https://localhost'), db, { TENON_SANDBOX:'true' })
      assert.equal(page.publicPage,true)
      assert(page.heading.startsWith(title))
      assert.equal(page.canonical,'https://localhost'+path)
    }
    const {createApi} = await load('src/platform/api.ts')
    const api = createApi(db, {TENON_SANDBOX:'true'})
    for (const file of ['sitemap.xml','llms.txt']) {
      const document = await (await api(new Request('https://localhost/'+file))).text()
      assert.match(document, /localhost\/reviews/)
      assert.match(document, /localhost\/zh\/reviews/)
    }
    assert.deepEqual((await rpc('tools/call', { name: 'review.mine', arguments: {} })).structuredContent, result)
    const state = await snapshot(db)
    assert.equal(state.reviews.length, 1)
    assert.equal(state.reviews[0].user_id, member.user.id)
    assert.equal(state.reviews[0].workspace_id, state.workspaces.find(w => w.owner_user_id === member.user.id).id)
    assert(state.schema_migrations.some(m => m.id === 'reviews.v3'))
    const { Selection } = await load('src/platform/db/select.ts')
    const { readOnly } = await load('src/platform/db/repo.ts')
    const selected = await readOnly(db, repo => new Selection(repo, db).owned('reviews', sql`WHERE id=${id}`, sql`body`))
    assert.deepEqual(selected, [{body:input.body}])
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

// 用真实的 v1 库测试逐列升级、重复打开、回滚、降级和 D1 的部署前置条件。
// 先用当前空库建表，再还原 v1 表，保证每次只操作本次测试创建的隔离数据库。
const previous = [
  "INSERT INTO users(id,email,name,verified,created_at) VALUES('u','u@example.test','Tester',true,1)",
  "INSERT INTO workspaces(id,name,kind,owner_user_id,created_at) VALUES('w','Tester','personal','u',1)",
  "INSERT INTO reviews(id,user_id,workspace_id,body,created_at) VALUES('r','u','w','first',1)",
  'ALTER TABLE reviews DROP COLUMN summary',
  'ALTER TABLE reviews DROP COLUMN pinned',
  'ALTER TABLE reviews RENAME COLUMN body TO message',
  "UPDATE schema_migrations SET id='reviews.v1' WHERE id='reviews.v3'",
]
const upgraded = 'SELECT body,summary,pinned FROM reviews'

async function runtimeUpgrades() {
  // Windows 上原生 libSQL 可能保持文件映射，子进程结束后再清理整个隔离目录。
  node(root,'--input-type=module','--eval',`
    import assert from 'node:assert/strict'
    import {connectLibsql, openTurso} from './src/platform/turso.ts'
    const db = await connectLibsql('file:review-upgrade.db')
    try {
      await openTurso(db,'sandbox')
      for (const statement of ${JSON.stringify(previous)}) await db.execute(statement)
      await openTurso(db,'sandbox')
      await openTurso(db,'sandbox','verify')
      const [row] = (await db.execute(${JSON.stringify(upgraded)})).rows
      assert.deepEqual({...row},{body:'first',summary:'first',pinned:0})
    } finally { db.close() }
  `)
  const {localD1} = await load('tests/local-d1.ts')
  const {bootstrapD1, verifyD1, d1Upgrade} = await load('src/platform/db/bootstrap.ts')
  const proxy = await localD1(), db = proxy.env.DB
  try {
    await bootstrapD1(db,'production')
    await db.batch(previous.map(q => db.prepare(q)))
    await assert.rejects(verifyD1(db,'production'))
    const run = (to) => db.batch(d1Upgrade('production','reviews',to).trim().split(';').filter(s => s.trim()).map(s => db.prepare(s)))
    await assert.rejects(run(3))
    await run(2)
    await assert.rejects(run(2))
    await run(3)
    await verifyD1(db,'production')
    assert.deepEqual({...await db.prepare(upgraded).first()},{body:'first',summary:'first',pinned:0})
  } finally { await proxy.dispose() }

  if (!process.env.TEST_POSTGRES_URL) {
    console.log('未设置 TEST_POSTGRES_URL，跳过 PostgreSQL 项目增量检查。')
    return
  }
  const {Pool} = await import('pg')
  const {openPostgres} = await load('src/platform/db/runtime.pg.ts')
  const schema = 'reviews_' + randomUUID().replaceAll('-','')
  const connectionString = process.env.TEST_POSTGRES_URL
  const admin = new Pool({connectionString})
  const pool = new Pool({connectionString, options:'-c search_path=' + schema})
  try {
    await admin.query('CREATE SCHEMA ' + schema)
    try {
      assert.equal((await pool.query('SELECT current_schema() AS name')).rows[0].name, schema)
      await openPostgres(pool,'production','migrate')
      for (const statement of previous) await pool.query(statement)
      await assert.rejects(openPostgres(pool,'production','verify'))
      await openPostgres(pool,'production','migrate')
      await openPostgres(pool,'production','verify')
      assert.deepEqual((await pool.query(upgraded)).rows[0],{body:'first',summary:'first',pinned:false})
    } finally {
      await pool.end()
      await admin.query('DROP SCHEMA ' + schema + ' CASCADE')
    }
  } finally { await admin.end() }
  console.log('PostgreSQL 隔离 schema 的逐版升级和生产只读启动已通过。')
}

async function upgrades() {
  const { bootstrapSQLite } = await load('src/platform/db/bootstrap.node.ts')
  const { d1Schema, d1Upgrade } = await load('src/platform/db/bootstrap.ts')
  const { inspectMigrations } = await load('src/platform/db/migrations.ts')
  const { sqliteQuery } = await load('src/platform/db/runtime.ts')
  for (const worker of [false,true]) {
    const db = new DatabaseSync(':memory:')
    const boot = () => worker ? db.exec(d1Schema('sandbox')) : bootstrapSQLite(db, 'sandbox')
    const run = statement => {
      const query = sqliteQuery(statement)
      return db.prepare(query.sql).all(...query.params)
    }
    try {
      boot()
      db.exec(previous.join(';\n'))
      const status = await inspectMigrations(run, false)
      assert.deepEqual(status.pending.map(m => m.upgrades.map(v => v.to)), [[2,3]])
      assert(status.pending[0].upgrades[1].sql[0].includes('integer NOT NULL DEFAULT 0'))
      assert(status.projectFields.reviews.includes('message'))
      db.exec('ALTER TABLE reviews ADD COLUMN drift TEXT')
      assert.throws(boot)
      db.exec('ALTER TABLE reviews DROP COLUMN drift')
      if (worker) {
        assert.throws(boot)
        assert.throws(() => db.exec(d1Upgrade('production','reviews',2)))
        const migration = d1Upgrade('sandbox','reviews',2)
        assert.throws(() => db.exec(d1Upgrade('sandbox','reviews',3)))
        db.exec(migration)
        assert.throws(() => db.exec(migration))
        assert.equal(db.prepare('SELECT summary FROM reviews').get().summary,'first')
        db.exec(d1Upgrade('sandbox','reviews',3))
      } else {
        // 故意让最后一步字段探测失败，之前的 ALTER TABLE 必须随事务回滚。
        db.exec('ALTER TABLE users DROP COLUMN avatar_digest')
        assert.throws(boot, /avatar_digest/)
        assert.equal(db.prepare("SELECT 1 FROM pragma_table_info('reviews') WHERE name='pinned'").get(),undefined)
        assert.equal(db.prepare("SELECT 1 FROM schema_migrations WHERE id='reviews.v2'").get(),undefined)
        assert.equal(db.prepare('SELECT message FROM reviews').get().message,'first')
        db.exec('ALTER TABLE users ADD COLUMN avatar_digest TEXT')
      }
      boot()
      boot()
      assert.deepEqual({...db.prepare('SELECT body,summary,pinned FROM reviews').get()}, {body:'first',summary:'first',pinned:0})
      assert.deepEqual((await inspectMigrations(run, false)).pending, [])
      assert.deepEqual(db.prepare("SELECT id FROM schema_migrations WHERE id LIKE 'reviews.%' ORDER BY id").all()
        .map(r=>r.id),['reviews.v1','reviews.v2','reviews.v3'])
      db.exec("INSERT INTO schema_migrations VALUES ('reviews.v4','future',0)")
      assert.throws(boot)
      db.exec("DELETE FROM schema_migrations WHERE id='reviews.v4'; ALTER TABLE reviews DROP COLUMN summary")
      assert.throws(boot)
    } finally { db.close() }
  }
}

try {
  copyApp(root)
  for (const file of starters) assert(existsSync(path(file)), '缺少项目扩展入口 ' + file)
  for (const [file, contents] of Object.entries(files)) writeFileSync(path(file), contents)
  // 评价示例需要普通用户签发仅限本人提交和查询的令牌。
  const product = {brand:'Review',brandZh:'评价',features:['agents','support'],personalApiKeys:true}
  writeFileSync(path('src/product.json'), JSON.stringify({...product,features:['agents']}))
  const missing = spawnSync(process.execPath, ['scripts/check-arch.mjs'], {cwd:root,encoding:'utf8',windowsHide:true})
  assert.equal(missing.status,1)
  assert.match(missing.stderr,/reviews 依赖 support/)
  writeFileSync(path('src/product.json'), JSON.stringify(product))
  const moduleDir = 'src/modules/reviews'
  mkdirSync(path(moduleDir), { recursive:true })
  const implementation = files['src/domain/project.ts'].replaceAll("from './", "from '../../domain/")
  writeFileSync(path(moduleDir + '/domain.ts'), implementation)
  writeFileSync(path('src/domain/project.ts'), "export { projectDomain, reviews, type ProjectState } from '../modules/reviews/domain.ts'\n")
  mkdirSync(dirname(path(nested)))
  writeFileSync(path(nested), schema)
  writeFileSync(path('src/routes/{-$locale}.reviews.tsx'), `import { createFileRoute } from '@tanstack/react-router'
import { pageLoader, routeHead } from '../ssr.ts'
export const Route = createFileRoute('/{-$locale}/reviews')({
  loader:pageLoader,
  head:({ loaderData }) => routeHead(loaderData),
  component:() => <h1>Reviews</h1>,
})
`)
  node(root, 'scripts/generate-schema.mjs')
  assert.match(read(pg), /from '\.\/reviews\/feedback\.pg\.ts'/)
  const generated = read(nested.replace('.sqlite.ts', '.pg.ts'))
  assert.match(generated, /from '\.\.\/columns\.pg\.ts'/)
  assert.match(generated, /table\('reviews'/)
  node(root, 'scripts/check-arch.mjs')
  const badUi = path(moduleDir + '/ui.tsx')
  writeFileSync(badUi, "import './store.ts'\n")
  writeFileSync(path(moduleDir + '/store.ts'), 'export {}')
  const mixed = spawnSync(process.execPath, ['scripts/check-arch.mjs'], {cwd:root,encoding:'utf8',windowsHide:true})
  assert.equal(mixed.status,1)
  assert.match(mixed.stderr,/前端层禁止依赖 .*store\.ts/)
  rmSync(badUi)
  rmSync(path(moduleDir + '/store.ts'))
  node(root, 'scripts/generate-routes.mjs')
  node(root, join(source, 'node_modules/typescript/bin/tsc'), '--noEmit')
  node(root, '--test', '--test-name-pattern=两种方言', 'src/platform/db/schema.test.ts')
  await exercise()
  await upgrades()
  await runtimeUpgrades()
  console.log('评价模块通过双语公开页、筛选、委派、权限、幂等、审计、OpenAPI、MCP、备份恢复和增量迁移检查。')
} finally {
  const target = realpathSync(root)
  assert.equal(dirname(target), parent)
  assert(basename(target).startsWith('project-reviews-'))
  rmSync(target, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 })
}
