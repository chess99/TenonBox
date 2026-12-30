import { localD1 } from '../../../tests/local-d1.ts'
import assert from 'node:assert/strict'
import { projectModules } from '../../contracts/project.ts'
import { allModules, core, modules } from '../../contracts/modules.ts'
import { mkdtempSync, rmSync } from 'node:fs'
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
import { version as schemaVersion, d1Schema, d1Upgrade } from './bootstrap.ts'
import { scopedHyperdrive, deferInScope, withHyperdrive } from './hyperdrive.ts'
import { HttpError } from '../storage.ts'
import { Selection } from './select.ts'
import { identityDatabase } from '../identity/transaction.ts'
import { access, readOnly, table } from './repo.ts'
import { inspectMigrations, migrations, projects } from './migrations.ts'
import { connectD1, openD1, sqliteQuery, type RelationalDb } from './runtime.ts'
import { openPostgres, openSQLite } from './runtime.node.ts'
import * as pg from './schema.pg.ts'
import * as sqlite from './schema.sqlite.ts'

const projectSql = 'CREATE TABLE project_notes (id TEXT PRIMARY KEY, title TEXT NOT NULL)'
const projectSQLite = sqliteTable('project_notes', { id: text('id').primaryKey(), title:text('title').notNull() })
const projectPG = pgTable('project_notes', { id: pgText('id').primaryKey(), title:pgText('title').notNull() })
const status = (code: number) => (error: unknown) => error instanceof HttpError && error.status === code
async function migrationHistory(db: RelationalDb) {
  const report = await access(db, repo => inspectMigrations(repo.rows, repo.pg))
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
  generateSchema(process.cwd(), true)
  assert.throws(() => table('missingTable'), /未注册/)
  const expected = layout(sqlite)
  assert.deepEqual(Object.keys(expected).sort(), [...core.tables, ...Object.values(projectModules).flatMap(mod => mod.tables), ...allModules.flatMap(key => modules[key].tables)].sort())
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

test('billing.v2 保留 v1 的限时会员，只允许零积分赠送没有到期日', async t => {
  for (const d1 of [false, true]) {
    const db = new DatabaseSync(':memory:')
    t.after(() => db.close())
    db.exec(d1Schema('production'))
    db.exec(`UPDATE schema_migrations SET id='billing.v1' WHERE id='billing.v2';
      DROP TABLE memberships;
      CREATE TABLE memberships(id text PRIMARY KEY, workspace_id text, user_id text, plan_id text,
        name text, credits integer, expires_at integer NOT NULL, starts_at integer, source text, created_at integer);
      INSERT INTO users(id,email,name,verified,created_at) VALUES('u','u@example.org','A',1,1);
      INSERT INTO workspaces(id,name,kind,owner_user_id,created_at) VALUES('w','A','personal','u',1);
      INSERT INTO plans(id,name,price,credits,interval,enabled,sort_order) VALUES('p','PRO',100,0,'once',1,0);
      INSERT INTO memberships VALUES('old','w','u','p','PRO',0,200,100,'gift',100)`)
    await assert.rejects(openSQLite(db, 'production'), status(503))
    if (d1) db.exec(d1Upgrade('production', 'billing', 2))
    else await openSQLite(db, 'production', 'migrate')
    await openSQLite(db, 'production', 'migrate')
    await openSQLite(db, 'production')
    assert.equal(db.prepare("SELECT expires_at FROM memberships WHERE id='old'").get()?.expires_at, 200)
    const insert = db.prepare("INSERT INTO memberships VALUES(?,'w','u','p','PRO',?,NULL,300,?,300)")
    assert.throws(() => insert.run('invalid',0,'code'), /membership_lifetime_gift/)
    assert.throws(() => insert.run('invalid',1,'gift'), /membership_lifetime_gift/)
    insert.run('permanent',0,'gift')
    assert.throws(() => insert.run('duplicate',0,'gift'), /UNIQUE/)
    assert.throws(() => db.exec(d1Upgrade('production','billing',2)), /meta_singleton/)
  }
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
  await assert.rejects(readOnly(target, repo => repo.rows(sql`WITH candidate AS (SELECT id FROM tenon_limits)
    DELETE FROM tenon_limits WHERE id IN (SELECT id FROM candidate)`)), /readonly/)
  assert.equal(db.prepare('SELECT count(*) AS n FROM tenon_limits').get()?.n, 1)
  assert.equal(await target.count('other', 9), 2)
})

test('账本余额与写入同事务提交和回滚，佣金热查询命中表达式索引', async t => {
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

test('生产 SQLite 只验收结构，空库无写入，索引漂移不会登记为已迁移', async t => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  await assert.rejects(openSQLite(db, 'production'), status(503))
  assert.equal(db.prepare('SELECT count(*) AS n FROM sqlite_schema').get()?.n, 0)
  const store = await openSQLite(db,'production','migrate')
  await openSQLite(db,'production')
  db.exec("DROP INDEX users_created; CREATE INDEX users_created ON users(id,created_at)")
  const report = await readOnly(store, repo => inspectMigrations(repo.rows, false))
  assert.deepEqual(report.pending.map(m => m.invalidIndexes), [['users_created']])
  await assert.rejects(openSQLite(db,'production'), status(503))
  db.exec("DELETE FROM schema_migrations WHERE id='core.v2'")
  await assert.rejects(openSQLite(db,'production','migrate'), /users_created/)
  assert.equal(db.prepare("SELECT 1 FROM schema_migrations WHERE id='core.v2'").get(),undefined)
})

test('同一用户只能有一个个人空间，其他空间不受此约束', async t => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  await openSQLite(db,'sandbox')
  db.exec("INSERT INTO users(id,email,name,verified,created_at) VALUES('owner','owner@example.org','Owner',1,1)")
  const add = db.prepare("INSERT INTO workspaces VALUES (?, 'Workspace', ?, 'owner', 1, 0)")
  add.run('a','personal')
  add.run('t','team')
  add.run('another','team')
  assert.throws(() => add.run('b','personal'), /UNIQUE/)
})

test('SQLite 缺失字段时拒绝启动，不伪造结构版本', async t => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  const store = await openSQLite(db, 'sandbox')
  db.exec("DELETE FROM schema_migrations WHERE id='core.v2'; ALTER TABLE users DROP COLUMN avatar_digest")
  const drift = await readOnly(store, repo => inspectMigrations(repo.rows, false))
  assert.deepEqual(drift.pending.map(m => [m.id,m.missingColumns]), [['core.v2', ['users.avatar_digest']]])
  await assert.rejects(openSQLite(db, 'sandbox'), /avatar_digest/)
  assert.equal(db.prepare("SELECT 1 FROM schema_migrations WHERE id='core.v2'").get(), undefined)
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
  const order = db.prepare(`INSERT INTO orders
    (id,workspace_id,user_id,plan_id,amount,currency,credits,interval,status,reference,created_at)
    VALUES (?, 'w','u','submission',500,'USD',0,'once','pending',?,1)`)
  order.run('one', null)
  order.run('two', null)
  order.run('three', 'receipt')
  assert.throws(() => order.run('four', 'receipt'), /orders.reference/)
  db.exec("INSERT INTO redeem_codes (code,amount,limit_count,used_count,expires_at) VALUES ('abc',10,2,0,100)")
  const claim = db.prepare("INSERT INTO redeem_claims (code,user_id,workspace_id,claimed_at,rights_json) VALUES ('abc','u','w',1,'{\"grantId\":\"first\"}')")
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
  const proxy = await localD1()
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
  await assert.rejects(connectD1(DB, 'sandbox'), status(503))
  assert.equal((await db.orm.select().from(sqlite.tenonMeta).get())?.envMode, 'production')
  await contract(db)
  assert.equal(await DB.prepare('SELECT count(*) FROM tenon_assert').first('count(*)'), 0)
  await DB.prepare('DROP TRIGGER tenon_assert_rows').run()
  await assert.rejects(connectD1(DB, 'production'), status(503))
  await openD1(DB, 'production')
  await DB.prepare('DROP INDEX users_created').run()
  await DB.prepare('CREATE INDEX users_created ON users(id)').run()
  await assert.rejects(connectD1(DB, 'production'), status(503))
  await DB.prepare('DROP INDEX users_created').run()
  await openD1(DB, 'production')
  await DB.prepare('DROP TRIGGER wallet_insert').run()
  await assert.rejects(connectD1(DB, 'production'), status(503))
  await openD1(DB, 'production')
  await DB.prepare(projectSql).run()
  await db.orm.batch([db.orm.insert(projectSQLite).values({id:'one',title:'first'}),
    db.orm.update(projectSQLite).set({title:'second'}).where(eq(projectSQLite.id,'one'))])
  assert.deepEqual(await db.orm.select().from(projectSQLite),[{id:'one',title:'second'}])
  assert.equal((await db.withSchema({ projectNotes:projectSQLite }).query.projectNotes.findFirst())?.title,'second')
  await db.orm.delete(projectSQLite).where(eq(projectSQLite.id,'one'))
  await t.test('D1 多工作区按版本排序去重，提交时冲突则整批重读', async () => {
    await DB.batch([
      DB.prepare(`INSERT INTO users(id,email,name,role,verified,created_at)
        VALUES ('a','a@example.org','甲','user',1,1),('z','z@example.org','乙','user',1,2)`),
      DB.prepare("INSERT INTO workspaces VALUES ('a','甲','personal','a',1,0),('z','乙','personal','z',2,0)"),
      DB.prepare("INSERT INTO workspace_members VALUES ('a','a','owner'),('z','z','owner')"),
    ])
    const migrations = await inspectMigrations(db.rows, false)
    assert.deepEqual(migrations.pending, [])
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
  await t.test('任意已登记个人表支持局部投影且绑定原工作区，拒绝错误归属', async () => {
    await readOnly(db, async repo => {
      const q = new Selection(repo, db)
      const [row] = await q.owned('inboxMessages', sql`WHERE id='t'`, sql`body`)
      assert.deepEqual(row, {body:'正文'})
      await assert.rejects(q.owned('appConfig', sql``), /个人表必须包含/)
    }, {workspaces:[]})
    await db.atomic([{ query:sql`INSERT INTO inbox_messages VALUES ('misbound','a','z','通知','正文',0,1)`, expected:1 }])
    await assert.rejects(readOnly(db, repo => new Selection(repo, db).owned('inboxMessages', sql`WHERE id='misbound'`), {workspaces:[]}), status(409))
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
      const auth = identityDatabase(db)
      const adapter = auth.database as typeof db.orm
      for (const code of ['40001','40P01','23505']) {
        let calls = 0
        await assert.rejects(adapter.transaction(async () => {
          await access(auth.current(), async repo => {
            calls++
            await repo.rows(sql.raw(`DO $$ BEGIN RAISE EXCEPTION 'test' USING ERRCODE = '${code}'; END; $$`))
          })
        }), status(409))
        assert.equal(calls, 1, '已中止的身份事务不能重跑回调')
        assert.equal(auth.current(), db)
      }
      let outer = 0
      await access(db, async repo => {
        if (++outer === 1) await repo.rows(sql`DO $$ BEGIN RAISE EXCEPTION 'retry' USING ERRCODE = '40001'; END; $$`)
        await repo.rows(sql`SELECT 1`)
      })
      assert.equal(outer, 2, '外层事务在回滚后应允许重试')
      await pool.query("DELETE FROM schema_migrations WHERE id='core.v2'")
      const report = await readOnly(db, repo => inspectMigrations(repo.rows, true))
      assert.deepEqual(report.pending.map(m => m.id), ['core.v2'])
      await assert.rejects(openPostgres(pool, 'sandbox', 'verify'), /未完成迁移/)
      await migrationHistory(await openPostgres(pool, 'sandbox'))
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
      await pool.query(`DROP INDEX memberships_lifetime;
        ALTER TABLE memberships DROP CONSTRAINT membership_lifetime_gift, ALTER COLUMN expires_at SET NOT NULL;
        UPDATE schema_migrations SET id='billing.v1' WHERE id='billing.v2';
        INSERT INTO users(id,email,name,verified,created_at) VALUES('u','u@example.org','A',true,1);
        INSERT INTO workspaces(id,name,kind,owner_user_id,created_at) VALUES('w','A','personal','u',1);
        INSERT INTO plans(id,name,price,credits,"interval",enabled,sort_order) VALUES('p','PRO',100,0,'once',true,0);
        INSERT INTO memberships VALUES('old','w','u','p','PRO',0,200,100,'gift',100)`)
      await assert.rejects(openPostgres(pool, 'sandbox', 'verify'), /未完成迁移/)
      await openPostgres(pool, 'sandbox', 'migrate')
      await openPostgres(pool, 'sandbox', 'verify')
      assert.equal(Number((await pool.query("SELECT expires_at FROM memberships WHERE id='old'")).rows[0].expires_at),200)
      const insert = "INSERT INTO memberships VALUES($1,'w','u','p','PRO',0,NULL,300,$2,300)"
      await assert.rejects(pool.query(insert,['invalid','code']), /membership_lifetime_gift/)
      await pool.query(insert,['permanent','gift'])
      await assert.rejects(pool.query(insert,['duplicate','gift']), /memberships_lifetime/)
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
    return { rows: [{ env_mode:'sandbox', schema_version:schemaVersion, indexes_ready:true, applied:migrations.map(m => m.id),
      project_fields: [
        ...migrations.map(m=>({table_name:null, column_name:m.id})),
        ...projects.flatMap(p=>p.tables.flatMap(t=>t.columns.map(column_name=>({table_name:t.table,column_name})))),
      ] }] }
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
