import assert from 'node:assert/strict'
import { allModules, core, modules } from '../../contracts/modules.ts'
import { existsSync, readFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import type { D1Database } from '@cloudflare/workers-types'
import { eq, getTableColumns, getTableName, sql, type Table } from 'drizzle-orm'
import { pgTable, text as pgText } from 'drizzle-orm/pg-core'
import { sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { Pool } from 'pg'
import { generateSchema } from '../../../scripts/generate-schema.mjs'
import { version as schemaVersion, d1Schema } from './bootstrap.ts'
import { scopedHyperdrive, deferInScope, withHyperdrive } from './hyperdrive.ts'
import { HttpError } from '../storage.ts'
import { access, readOnly, table } from './repo.ts'
import { inspectMigrations, migrations } from './migrations.ts'
import { connectD1, openD1, sqliteQuery, type RelationalDb } from './runtime.ts'
import { openPostgres, openSQLite } from './runtime.node.ts'
import * as pg from './schema.pg.ts'
import * as sqlite from './schema.sqlite.ts'

const projectSql = 'CREATE TABLE project_notes (id TEXT PRIMARY KEY, title TEXT NOT NULL)'
const projectSQLite = sqliteTable('project_notes', { id: text('id').primaryKey(), title:text('title').notNull() })
const projectPG = pgTable('project_notes', { id: pgText('id').primaryKey(), title:pgText('title').notNull() })
const manifest = new URL('../../../.tenonbox.json', import.meta.url)
const installed: (keyof typeof modules)[] = existsSync(manifest)
  ? JSON.parse(readFileSync(manifest, 'utf8')).modules : allModules as (keyof typeof modules)[]
const status = (code: number) => (error: unknown) => error instanceof HttpError && error.status === code
// 新表有表级外键，SQLite 无法单独删除 user_id。按旧版结构重建空表。
const legacyApprovals = `CREATE TABLE approvals (
  id TEXT NOT NULL PRIMARY KEY, agent_id TEXT NOT NULL REFERENCES agent_tokens(id),
  workspace_id TEXT NOT NULL REFERENCES workspaces(id), operation TEXT NOT NULL,
  input_json TEXT NOT NULL, quote_json TEXT, status TEXT NOT NULL, created_at INTEGER NOT NULL, decided_at INTEGER
)`

async function migrationHistory(db: RelationalDb) {
  const report = await access(db, repo => inspectMigrations(repo.rows, repo.pg))
  assert.equal(report.legacyMissingTable, false)
  assert.equal(report.known, migrations.length)
  assert.deepEqual(report.pending, [])
  assert.deepEqual(report.applied.map(({ id, name }) => ({ id, name })), migrations.map(({ id, name }) => ({ id, name })))
  for (const record of report.applied) assert(Number.isSafeInteger(record.appliedAt) && record.appliedAt > 0)
  return report.applied
}

function layout(schema: Record<string, Table>) {
  return Object.fromEntries(Object.values(schema).map(table => [
    getTableName(table), Object.values(getTableColumns(table)).map(c => c.name).sort(),
  ]))
}

test('两种方言的全部表名和列集合一致', () => {
  generateSchema(process.cwd(), installed, true)
  assert.throws(() => table('missingTable'), /未注册/)
  const expected = layout(sqlite)
  assert.deepEqual(Object.keys(expected).sort(), [...core.tables, ...installed.flatMap(key => modules[key].tables)].sort())
  assert.deepEqual(layout(pg), expected)
})

test('D1 部署脚本可重复执行，拒绝跨环境接管已有实例', t => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  db.exec(d1Schema('production'))
  db.exec(d1Schema('production'))
  assert.equal(db.prepare('SELECT count(*) AS n FROM schema_migrations').get()?.n, migrations.length)
  assert.throws(() => db.exec(d1Schema('sandbox')), /meta_singleton/)
  db.exec('UPDATE tenon_meta SET schema_version=1')
  assert.throws(() => db.exec(d1Schema('production')), /meta_singleton/)
})

test('SQLite 只读事务不获取写锁，批量写入和原始变更均受限', async t => {
  const path = mkdtempSync(join(tmpdir(), 'tenon-read-'))
  const db = new DatabaseSync(join(path, 'store.sqlite'))
  const target = await openSQLite(db, 'sandbox')
  const other = new DatabaseSync(join(path, 'store.sqlite'))
  t.after(() => { other.close(); db.close(); rmSync(path, {recursive:true}) })
  await readOnly(target, async repo => {
    const count = async () => (await repo.rows(sql`SELECT count(*) AS n FROM tenon_limits`))[0].n
    assert.equal(await count(), 0)
    other.exec("INSERT INTO tenon_limits VALUES ('other', 1, 9)")
    assert.equal(await count(), 0)
    assert.throws(() => repo.writes.push({query:sql`DELETE FROM tenon_limits`, expected:1}))
    await assert.rejects(async () => repo.rows(sql`DELETE FROM tenon_limits`), /只读/)
  })
  assert.equal(db.prepare('SELECT count(*) AS n FROM tenon_limits').get()?.n, 1)
})

test('账本余额与写入同事务提交和回滚，佣金热查询命中表达式索引', {
  skip: !installed.includes('billing'),
}, async t => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  const target = await openSQLite(db,'sandbox')
  db.exec(`INSERT INTO users(id,email,name,verified,created_at) VALUES('u','u@example.org','A',1,1);
    INSERT INTO workspaces(id,name,kind,owner_user_id,created_at) VALUES('w','A','personal','u',1);
    INSERT INTO credit_ledger VALUES('e','w','u','grant',42,'grant','u',1)`)
  const balance = () => db.prepare("SELECT balance FROM credit_balances WHERE workspace_id='w'").get()?.balance
  assert.equal(balance(), 42)
  const adjust = {query:sql`UPDATE credit_ledger SET amount=10 WHERE id='e'`,expected:1}
  await assert.rejects(target.atomic([adjust, {query:sql`DELETE FROM credit_ledger WHERE id='absent'`, expected:1}]))
  assert.equal(balance(), 42)
  await target.atomic([adjust])
  assert.equal(balance(), 10)
  db.exec('DELETE FROM credit_ledger')
  assert.equal(balance(), 0)
  const plan = db.prepare("EXPLAIN QUERY PLAN SELECT * FROM orders WHERE status='paid' AND json_extract(commission_json, '$.userId')=?").all('u')
  assert.match(JSON.stringify(plan),/orders_partner_status/)
})

test('SQLite 文件重复初始化、外键、环境隔离和实际表结构', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'tenon-schema-'))
  const db = new DatabaseSync(join(dir, 'test.sqlite'))
  t.after(() => { db.close(); rmSync(dir, { recursive: true }) })
  const first = await openSQLite(db, 'sandbox')
  const history = await migrationHistory(first)
  await first.count('saved', 42)
  const second = await openSQLite(db, 'sandbox')
  assert.deepEqual(await migrationHistory(second), history)
  assert.equal(await second.count('saved', 42), 2)
  assert.equal(db.prepare('PRAGMA foreign_keys').get()?.foreign_keys, 1)
  assert.equal(db.prepare('PRAGMA busy_timeout').get()?.timeout, 5000)
  assert.equal(db.prepare('PRAGMA journal_mode').get()?.journal_mode, 'wal')
  assert.throws(() => db.exec("INSERT INTO workspace_members VALUES ('missing', 'missing', 'owner')"), /FOREIGN KEY/)
  assert.throws(() => db.exec("INSERT INTO tenon_meta(id,env_mode,schema_version,updated_at) VALUES (2, 'production', 1, 0)"), /meta_singleton/)
  await assert.rejects(openSQLite(db, 'production'), status(503))
  assert.equal((await second.orm.select().from(sqlite.tenonMeta).get())?.envMode, 'sandbox')
  const tables = db.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all()
  const columns = db.prepare('SELECT name FROM pragma_table_info(?) ORDER BY name')
  assert.deepEqual(Object.fromEntries(tables.map(({ name }) => [name, columns.all(name).map(c => c.name)])), layout(sqlite))
  db.exec('UPDATE tenon_meta SET schema_version=1')
  await assert.rejects(openSQLite(db, 'sandbox'), status(503))
  db.exec('DELETE FROM tenon_meta')
  await assert.rejects(openSQLite(db, 'production'), status(503))
  assert.equal(db.prepare('SELECT * FROM tenon_meta').get(), undefined)
})

test('历史关系库升级保留权限组和待审记录，补齐更新时间和审批归属', async t => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  await openSQLite(db, 'sandbox')
  db.exec(`DROP TABLE schema_migrations;
    ALTER TABLE roles DROP COLUMN updated_at;
    ALTER TABLE workspaces DROP COLUMN version;
    INSERT INTO users(id,email,name,role,verified,created_at) VALUES ('u','old@example.org','历史用户','user',1,11);
    INSERT INTO workspaces VALUES ('w','个人','personal','u',11);
    INSERT INTO workspace_members VALUES ('w','u','owner');
    INSERT INTO roles VALUES ('r','客服','["ticket.respond"]',2,22);`)
  if (installed.includes('agents')) {
    db.exec(`
      DROP TABLE approvals;
      ${legacyApprovals};
      INSERT INTO agent_tokens(id,workspace_id,user_id,name,digest,scopes_json,expires_at,created_at)
        VALUES ('a','w','u','助手','hash','["ticket.respond"]',90,30);
      INSERT INTO approvals(id,agent_id,workspace_id,operation,input_json,status,created_at)
        VALUES ('p','a','w','ticket.respond','{}','pending',33)`)
  }
  if (installed.includes('showcase')) {
    db.exec(`ALTER TABLE submissions DROP COLUMN cover;
      ALTER TABLE submissions DROP COLUMN review_note;
      ALTER TABLE submissions DROP COLUMN review_version;
      INSERT INTO orders(id,workspace_id,user_id,plan_id,amount,currency,credits,interval,status,created_at)
        VALUES ('old-order','w','u','submission',500,'USD',0,'once','paid',11);
      INSERT INTO submissions(id,workspace_id,user_id,order_id,title,body,url,status,created_at)
        VALUES ('old-listing','w','u','old-order','旧作品','旧简介','https://example.org/','approved',12)`)
  }
  for (let i = 0; i < 2; i++) {
    const upgraded = await openSQLite(db, 'sandbox')
    await migrationHistory(upgraded)
    assert.equal((await upgraded.orm.query.workspaces.findFirst())?.version, i)
    if (installed.includes('showcase')) {
      const oldListing = db.prepare("SELECT status,order_id,review_version,review_note,cover FROM submissions WHERE id='old-listing'").get()
      assert.deepEqual({ ...oldListing }, { status: 'approved', order_id: 'old-order', review_version: null, review_note: null, cover: null })
    }
    db.exec('UPDATE workspaces SET version=version+1')
    assert.equal((await upgraded.orm.query.roles.findFirst())?.updatedAt, 22)
    if (installed.includes('agents')) {
      const approval = db.prepare('SELECT user_id, status FROM approvals').get()
      assert.equal(approval?.user_id, 'u')
      assert.equal(approval?.status, 'pending')
    }
  }
})

test('用户邮箱、订单支付凭证和每人每码的领取记录不能重复', async t => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  const runtime = await openSQLite(db, 'sandbox')
  const user = { id: 'u', email: 'u@example.invalid', name: '甲', role: 'user', verified: true, createdAt: Date.now() } as const
  await runtime.transaction(async tx => {
    await tx.insert(sqlite.users).values(user)
    await tx.insert(sqlite.workspaces).values({ id: 'w', name: '个人', kind: 'personal', ownerUserId: 'u', createdAt: 1 })
  })
  assert.deepEqual(await runtime.orm.select().from(sqlite.users).get(), { ...user, disabledAt:null,avatarId:null,avatarSize:null,avatarDigest:null, provisionedAt:null, verifiedAt:null, updatedAt:0, image:null })
  assert.equal((await runtime.orm.query.workspaces.findFirst())?.version, 0)
  assert.equal(await runtime.orm.select().from(sqlite.users).where(eq(sqlite.users.id, 'absent')).get(), undefined)
  assert.throws(() => db.exec("INSERT INTO users (id,email,name,role,verified,created_at) VALUES ('v','u@example.invalid','乙','user',0,1)"), /users.email/)
  if (!installed.includes('billing')) return
  const order = db.prepare(`INSERT INTO orders
    (id,workspace_id,user_id,plan_id,amount,currency,credits,interval,status,reference,created_at)
    VALUES (?, 'w','u','submission',500,'USD',0,'once','pending',?,1)`)
  order.run('one', null)
  order.run('two', null)
  order.run('three', 'receipt')
  assert.throws(() => order.run('four', 'receipt'), /orders.reference/)
  db.exec("INSERT INTO redeem_codes (code,amount,limit_count,used_count,expires_at) VALUES ('abc',10,2,0,100)")
  const claim = db.prepare("INSERT INTO redeem_claims (code,user_id,workspace_id,claimed_at) VALUES ('abc','u','w',1)")
  claim.run()
  assert.throws(() => claim.run(), /redeem_claims.code, redeem_claims.user_id/)
})

async function contract(db: RelationalDb) {
  const until = Date.now() + 60_000
  const hits = await Promise.all(Array.from({ length: 5 }, () => db.count('current', until)))
  assert.deepEqual(hits.sort(), [1, 2, 3, 4, 5])
  await db.count('old', until - 1)
  assert.equal(await db.prune(until), 1)
  assert.equal(await db.prune(until), 0)
  const add = { query: sql`UPDATE tenon_limits SET hits=hits+1 WHERE id=${'current'}`, expected: 1 }
  const miss = { query: sql`UPDATE tenon_limits SET hits=0 WHERE hits < ${0}`, expected: 1 }
  await assert.rejects(db.atomic([]), RangeError)
  await assert.rejects(db.atomic([{ query: sql`SELECT 1`, expected: 1 }]), TypeError)
  await assert.rejects(db.atomic([{ ...miss, expected: 0 }]), RangeError)
  await assert.rejects(db.atomic([miss]), status(409))
  await assert.rejects(db.atomic([add, miss]), status(409))
  await assert.rejects(db.atomic([{ ...add, expected: 2 }]), status(409))
  assert.equal(await db.count('current', until), 6)
  await db.atomic([add, add])
  assert.equal(await db.count('current', until), 9)
  await db.count('second', until)
  const both = sql`UPDATE tenon_limits SET hits=hits+1`
  await assert.rejects(db.atomic([{ query: both, expected: 1 }]), status(409))
  await db.atomic([{ query: both, expected: 2 }])
  assert.equal(await db.count('second', until), 3)
}

test('SQLite 串行交互事务、失败回滚、限流和条件写入', async t => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  const runtime = await openSQLite(db, 'sandbox')
  const insert = runtime.transaction(async tx => {
    assert(db.isTransaction)
    await tx.insert(sqlite.tenonLimits).values({ id: 'failed', hits: 1, untilMs: 5 })
    throw new Error('主动取消')
  })
  const read = runtime.orm.select().from(sqlite.tenonLimits).all()
  await assert.rejects(insert, /主动取消/)
  assert.deepEqual(await read, [])
  db.exec(projectSql)
  await runtime.orm.transaction(async tx => {
    await tx.insert(projectSQLite).values({id:'one',title:'first'})
    await tx.update(projectSQLite).set({title:'second'}).where(eq(projectSQLite.id,'one'))
  })
  assert.deepEqual(await runtime.orm.select().from(projectSQLite),[{id:'one',title:'second'}])
  assert.equal((await runtime.withSchema({ projectNotes:projectSQLite }).query.projectNotes.findFirst())?.title,'second')
  await runtime.orm.delete(projectSQLite).where(eq(projectSQLite.id,'one'))
  await contract(runtime)
})

test('D1 本地绑定幂等建表、环境隔离和批内行数断言回滚', async t => {
  const { getPlatformProxy } = await import('wrangler')
  const proxy = await getPlatformProxy<{ DB: D1Database }>({ persist: false, remoteBindings: false, envFiles: [] })
  t.after(() => proxy.dispose())
  const { DB } = proxy.env
  await assert.rejects(connectD1(DB, 'production'), status(503))
  assert.equal(await DB.prepare("SELECT 1 FROM sqlite_schema WHERE name='tenon_meta'").first(), null)
  const history = await migrationHistory(await openD1(DB, 'production'))
  const queries: string[] = []
  await connectD1({ prepare(query: string) {
    queries.push(query)
    return DB.prepare(query)
  } } as D1Database, 'production')
  assert.equal(queries.length, 1)
  assert.match(queries[0], /^SELECT /)
  await DB.prepare("DELETE FROM schema_migrations WHERE id=?").bind(migrations[0].id).run()
  await assert.rejects(connectD1(DB, 'production'), status(503))
  await DB.prepare("INSERT INTO schema_migrations(id,name,applied_at) VALUES (?,?,?)")
    .bind(history[0].id,history[0].name,history[0].appliedAt).run()
  const db = await openD1(DB, 'production')
  assert.deepEqual(await migrationHistory(db), history)
  await assert.rejects(openD1(DB, 'sandbox'), status(503))
  assert.equal((await db.orm.select().from(sqlite.tenonMeta).get())?.envMode, 'production')
  await contract(db)
  assert.equal(await DB.prepare('SELECT count(*) FROM tenon_assert').first('count(*)'), 0)
  await DB.prepare('DROP TRIGGER tenon_assert_rows').run()
  await assert.rejects(connectD1(DB, 'production'), status(503))
  await openD1(DB, 'production')
  await DB.prepare(projectSql).run()
  await db.orm.batch([db.orm.insert(projectSQLite).values({id:'one',title:'first'}),
    db.orm.update(projectSQLite).set({title:'second'}).where(eq(projectSQLite.id,'one'))])
  assert.deepEqual(await db.orm.select().from(projectSQLite),[{id:'one',title:'second'}])
  assert.equal((await db.withSchema({ projectNotes:projectSQLite }).query.projectNotes.findFirst())?.title,'second')
  await db.orm.delete(projectSQLite).where(eq(projectSQLite.id,'one'))
  await t.test('旧 D1 工作区补列，跨区批次排序去重，后一个版本冲突时整批重读', async () => {
    await DB.batch([
      DB.prepare('DROP TABLE schema_migrations'),
      ...(installed.includes('showcase') ? [DB.prepare('ALTER TABLE submissions DROP COLUMN review_version')] : []),
      ...(installed.includes('showcase') ? [DB.prepare('ALTER TABLE submissions DROP COLUMN review_note')] : []),
      ...(installed.includes('showcase') ? [DB.prepare('ALTER TABLE submissions DROP COLUMN cover')] : []),
      DB.prepare('ALTER TABLE roles DROP COLUMN updated_at'),
      DB.prepare("INSERT INTO roles VALUES ('r','客服','[]',2,22)"),
      ...(installed.includes('ai') ? [DB.prepare('ALTER TABLE tasks DROP COLUMN next_poll_at')] : []),
      ...(installed.includes('ai') ? [DB.prepare('ALTER TABLE tasks DROP COLUMN progress')] : []),
      ...(installed.includes('agents') ? [DB.prepare('DROP TABLE approvals')] : []),
      ...(installed.includes('agents') ? [DB.prepare(legacyApprovals)] : []),
      DB.prepare('ALTER TABLE workspaces DROP COLUMN version'),
      ...(installed.includes('billing') ? [
        DB.prepare('DROP TABLE trial_invitations'),
        DB.prepare('ALTER TABLE orders DROP COLUMN stripe_refund_json'),
        DB.prepare('DROP TABLE redeem_campaign_claims'),
        DB.prepare('DROP TABLE redeem_claims'),
        DB.prepare('DROP TABLE redeem_codes'),
        DB.prepare('DROP TABLE redeem_campaigns'),
        DB.prepare(`CREATE TABLE redeem_codes (
          code TEXT NOT NULL PRIMARY KEY, amount INTEGER NOT NULL, limit_count INTEGER NOT NULL,
          used_count INTEGER NOT NULL, expires_at INTEGER NOT NULL, plan_id TEXT REFERENCES plans(id),
          plan_name TEXT, member_days INTEGER,
          CHECK (limit_count > 0 AND used_count BETWEEN 0 AND limit_count)
        )`),
        DB.prepare("INSERT INTO redeem_codes (code, amount, limit_count, used_count, expires_at) VALUES ('OLD', 2, 1, 0, 100)"),
      ] : []),
      DB.prepare(`INSERT INTO users(id,email,name,role,verified,created_at)
        VALUES ('a','a@example.org','甲','user',1,1),('z','z@example.org','乙','user',1,2)`),
      DB.prepare("INSERT INTO workspaces VALUES ('a','甲','personal','a',1),('z','乙','personal','z',2)"),
      DB.prepare("INSERT INTO workspace_members VALUES ('a','a','owner'),('z','z','owner')"),
      ...(installed.includes('agents') ? [
        DB.prepare(`INSERT INTO agent_tokens(id,workspace_id,user_id,name,digest,scopes_json,expires_at,created_at)
          VALUES ('token','a','a','助手','hash','[]',90,30)`),
        DB.prepare(`INSERT INTO approvals(id,agent_id,workspace_id,operation,input_json,status,created_at)
          VALUES ('p','token','a','ticket.respond','{}','pending',33)`),
      ] : []),
    ])
    const legacy = await inspectMigrations(db.rows, false)
    assert.equal(legacy.legacyMissingTable, true)
    // Only fixture columns deliberately removed above should be added. Existing columns with no ledger entry need registration only.
    const missing = new Set(['0001_workspaces_version', '0002_roles_updated_at', '0003_approvals_user_id',
      '0004_redeem_campaign', '0005_stripe_refund', '0007_ai_progress', '0009a_submission_cover',
      '0009b_submission_review_note', '0009c_submission_review_version', '0070_code_pause', '0071_claim_expiry', '0072_claim_rights'])
    assert.deepEqual(legacy.pending.map(m => [m.id,m.statements]), migrations.map(m => [m.id,missing.has(m.id) ? m.sql : []]))
    await Promise.all([openD1(DB, 'production'), openD1(DB, 'production')])
    await migrationHistory(db)
    if (installed.includes('billing')) assert.deepEqual(await DB.prepare("SELECT campaign_id FROM redeem_codes WHERE code='OLD'").first(), { campaign_id: null })
    assert.equal(await DB.prepare('SELECT updated_at FROM roles').first('updated_at'), 22)
    if (installed.includes('agents')) assert.equal(await DB.prepare('SELECT user_id FROM approvals').first('user_id'), 'a')
    const versions = async () => (await db.rows(sql`SELECT version FROM workspaces ORDER BY id`)).map(r => r.version)
    assert.deepEqual(await versions(), [0, 0])
    let attempts = 0
    const scope = { workspaces: ['z', 'a', 'z'] }
    const observed = await access({ ...db, atomic(writes) {
      assert.equal(writes.length, 3)
      assert.deepEqual(writes.slice(0, 2).map(w => sqliteQuery(w.query).params[0]), ['a', 'z'])
      return db.atomic(writes)
    } }, async repo => {
      const rows = await repo.rows(sql`SELECT id FROM inbox_messages WHERE workspace_id='z'`)
      if (++attempts === 1) await access(db, async other => {
        other.writes.push({ query: sql`INSERT INTO inbox_messages VALUES ('t','z','z','通知','正文',0,1)`, expected: 1 })
      }, { workspaces: ['z'] })
      repo.writes.push({ query: sql`UPDATE users SET name=${String(rows.length)} WHERE id='a'`, expected: 1 })
      return rows.length
    }, scope)
    assert.equal(attempts, 2)
    assert.equal(observed, 1)
    assert.deepEqual(await versions(), [1, 2])
  })
  await t.test('全局写入校验空集，全站聚合同时检测工作区新增记录', async () => {
    let attempts = 0
    await access(db, async repo => {
      const rows = await repo.rows(sql`SELECT 1 FROM app_config WHERE key='first'`)
      if (++attempts === 1) await access(db, async other => {
        other.writes.push({ query: sql`INSERT INTO app_config VALUES ('first','true',1)`, expected: 1 })
      }, { global: true })
      if (!rows.length) repo.writes.push({ query: sql`INSERT INTO app_config VALUES ('stale','true',1)`, expected: 1 })
    }, { global: true })
    assert.equal(attempts, 2)
    assert.deepEqual(await db.rows(sql`SELECT 1 FROM app_config WHERE key='stale'`), [])
    attempts = 0
    await access(db, async repo => {
      const [row] = await repo.rows(sql`SELECT COUNT(*) AS n FROM inbox_messages`)
      if (++attempts === 1) await access(db, async other => {
        other.writes.push({ query: sql`INSERT INTO inbox_messages VALUES ('t2','a','a','通知','正文',0,1)`, expected: 1 })
      }, { workspaces: ['a'] })
      repo.writes.push({ query: sql`UPDATE app_config SET updated_at=${row.n} WHERE key='first'`, expected: 1 })
    }, { global: true, aggregate: true })
    assert.equal(attempts, 2)
    assert.equal((await db.rows(sql`SELECT updated_at FROM app_config WHERE key='first'`))[0].updated_at, 2)
  })
  await t.test('D1 关系行保留大段中文及代理对，条件竞争、批内异常均回滚', async () => {
    const parts = ['树'.repeat(349999) + '🍀', '海'.repeat(400000)]
    const add = parts.map((part, i) => ({
      query: sql`INSERT INTO app_config VALUES (${String(i)},${JSON.stringify(part)},1)`, expected: 1,
    }))
    await db.atomic(add)
    const update = { query: sql`UPDATE app_config SET updated_at=2 WHERE key='0' AND updated_at=1`, expected: 1 }
    const outcomes = await Promise.allSettled([db.atomic([update]), db.atomic([update])])
    assert.equal(outcomes.filter(v => v.status === 'fulfilled').length, 1)
    const overwrite = { query: sql`UPDATE app_config SET value_json='null' WHERE key='1'`, expected: 1 }
    await assert.rejects(db.atomic([overwrite, update]))
    await assert.rejects(db.atomic([overwrite, add[0]]))
    const rows = []
    for (const key of ['0', '1']) {
      const [row] = await db.rows(sql`SELECT value_json,updated_at FROM app_config WHERE key=${key}`)
      rows.push(row)
    }
    assert.equal(rows.map(r => JSON.parse(String(r.value_json))).join(''), parts.join(''))
    assert.equal(rows[0].updated_at, 2)
  })
})

const connectionString = process.env.TEST_POSTGRES_URL
test('PostgreSQL 并发初始化、隔离、行锁和原子写入', {
  skip: connectionString ? false : '未设置 TEST_POSTGRES_URL',
}, async () => {
  const schema = 'tenon_test_' + crypto.randomUUID().replaceAll('-', '')
  const admin = new Pool({ connectionString })
  const pool = new Pool({ connectionString, options: '-c search_path=' + schema })
  try {
    await admin.query('CREATE SCHEMA ' + schema)
    try {
      assert.equal((await pool.query('SELECT current_schema() AS name')).rows[0].name, schema)
      const [db] = await Promise.all([openPostgres(pool, 'sandbox'), openPostgres(pool, 'sandbox')])
      await migrationHistory(db)
      await pool.query(`DROP TABLE schema_migrations;
        ALTER TABLE workspaces DROP COLUMN version;
        ALTER TABLE roles DROP COLUMN updated_at;
        INSERT INTO roles VALUES ('r','客服','[]',2,22)`)
      if (installed.includes('ai')) await pool.query('ALTER TABLE tasks DROP COLUMN next_poll_at, DROP COLUMN progress')

      if (installed.includes('showcase')) await pool.query('ALTER TABLE submissions DROP COLUMN cover, DROP COLUMN review_note, DROP COLUMN review_version')
      if (installed.includes('agents')) await pool.query('ALTER TABLE approvals DROP COLUMN user_id')
      if (installed.includes('billing')) {
        await pool.query(`ALTER TABLE orders DROP COLUMN stripe_refund_json;
          DROP TABLE redeem_campaign_claims;
          ALTER TABLE redeem_codes DROP COLUMN campaign_id;
          DROP TABLE redeem_campaigns;
          INSERT INTO redeem_codes (code, amount, limit_count, used_count, expires_at) VALUES ('OLD', 2, 1, 0, 100)`)
      }
      const legacy = await access(db, repo => inspectMigrations(repo.rows, true))
      assert.equal(legacy.legacyMissingTable, true)
      const missing = new Set(['0001_workspaces_version', '0002_roles_updated_at', '0003_approvals_user_id',
        '0004_redeem_campaign', '0005_stripe_refund', '0007_ai_progress', '0009a_submission_cover',
        '0009b_submission_review_note', '0009c_submission_review_version'])
      assert.deepEqual(legacy.pending.map(m => [m.id,m.statements]), migrations.map(m => [m.id,missing.has(m.id) ? m.sql : []]))
      await migrationHistory(await openPostgres(pool, 'sandbox'))
      if (installed.includes('billing')) assert.deepEqual((await pool.query("SELECT campaign_id FROM redeem_codes WHERE code='OLD'")).rows, [{ campaign_id: null }])
      assert.equal((await db.orm.query.roles.findFirst())?.updatedAt, 22)
      await assert.rejects(openPostgres(pool, 'production'), status(503))
      await db.transaction(async tx => {
        const [meta] = await tx.select().from(pg.tenonMeta).for('update')
        assert.equal(meta.envMode, 'sandbox')
      })
      await pool.query(projectSql)
      await db.orm.transaction(async tx => {
        await tx.insert(projectPG).values({id:'one', title:'first'})
        await tx.update(projectPG).set({title:'second'}).where(eq(projectPG.id,'one'))
      })
      assert.deepEqual(await db.orm.select().from(projectPG),[{id:'one',title:'second'}])
      assert.equal((await db.withSchema({ projectNotes:projectPG }).query.projectNotes.findFirst())?.title,'second')
      await db.orm.delete(projectPG).where(eq(projectPG.id,'one'))
      await contract(db)
    } finally {
      await admin.query('DROP SCHEMA ' + schema + ' CASCADE')
    }
  } finally {
    await Promise.all([pool.end(), admin.end()])
  }
})


test('Hyperdrive pools belong to one invocation, including streams and deferred writes', async t => {
  const binding = { connectionString: 'postgresql://unused.invalid/local' }
  const db = () => scopedHyperdrive(binding, 'sandbox')
  let opened = 0, ended = 0
  const pools = new Set<Pool>()
  t.mock.method(Pool.prototype, 'query', async function(this: Pool) {
    assert(!pools.has(this)); pools.add(this); opened++
    return { rows: [{ env_mode:'sandbox', schema_version:schemaVersion, applied:migrations.map(m => m.id) }] }
  })
  t.mock.method(Pool.prototype, 'end', async function(this: Pool) { pools.delete(this); ended++ })
  assert.throws(db, /scope/)
  async function readPage() {
    const reads = await Promise.all([db(), db()])
    assert.equal(reads[0], reads[1])
    return reads[0]
  }
  const [one, two] = await Promise.all([withHyperdrive(readPage), withHyperdrive(readPage)])
  assert.notEqual(one, two); assert.equal(opened, 2); assert.equal(ended, 2)
  await assert.rejects(withHyperdrive(async () => { await db(); throw Error('handler') }), /handler/)
  assert.equal(ended, 3)

  let release!: () => void
  const pending = new Promise<void>(resolve => { release = resolve }), held: Promise<void>[] = []
  const response = await withHyperdrive(async () => {
    await db()
    deferInScope(pending)
    return new Response('complete', { status: 201, headers: { test: 'original' } })
  }, undefined, task => { held.push(task) })
  assert.equal(response.status, 201); assert.equal(response.headers.get('test'), 'original')
  assert.equal(await response.text(), 'complete'); assert.equal(ended, 3)
  release(); await Promise.all(held); assert.equal(ended, 4)

  const controller = new AbortController()
  let cancelled = 0
  const stream = await withHyperdrive(async () => {
    await db()
    return new Response(new ReadableStream({ cancel() { cancelled++ } }))
  }, controller.signal)
  controller.abort()
  await stream.body!.cancel()
  assert.equal(cancelled, 1); assert.equal(ended, 5)
  t.mock.method(Pool.prototype, 'query', async () => { throw Error('startup failed') })
  await assert.rejects(withHyperdrive(readPage), /startup failed/); assert.equal(ended, 6)
})
