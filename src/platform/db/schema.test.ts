import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import type { D1Database } from '@cloudflare/workers-types'
import { eq, getTableColumns, getTableName, sql, type Table } from 'drizzle-orm'
import { Pool } from 'pg'
import { HttpError } from '../storage.ts'
import { openD1, type RelationalDb } from './runtime.ts'
import { openPostgres, openSQLite } from './runtime.node.ts'
import * as pg from './schema.pg.ts'
import * as sqlite from './schema.sqlite.ts'

const status = (code: number) => (error: unknown) => error instanceof HttpError && error.status === code
function layout(schema: Record<string, Table>) {
  return Object.fromEntries(Object.values(schema).map(table => [
    getTableName(table), Object.values(getTableColumns(table)).map(c => c.name).sort(),
  ]))
}

test('两种方言的全部表名和列集合一致', () => {
  const expected = layout(sqlite)
  assert.equal(Object.keys(expected).length, 34)
  assert.deepEqual(layout(pg), expected)
})

test('SQLite 文件重复初始化、外键、环境隔离和实际表结构', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'tenon-schema-'))
  const db = new DatabaseSync(join(dir, 'test.sqlite'))
  t.after(() => { db.close(); rmSync(dir, { recursive: true }) })
  const first = await openSQLite(db, 'sandbox')
  await first.count('saved', 42)
  const second = await openSQLite(db, 'sandbox')
  assert.equal(await second.count('saved', 42), 2)
  assert.equal(db.prepare('PRAGMA foreign_keys').get()?.foreign_keys, 1)
  assert.equal(db.prepare('PRAGMA busy_timeout').get()?.timeout, 5000)
  assert.equal(db.prepare('PRAGMA journal_mode').get()?.journal_mode, 'wal')
  assert.throws(() => db.exec("INSERT INTO workspace_members VALUES ('missing', 'missing', 'owner')"), /FOREIGN KEY/)
  assert.throws(() => db.exec("INSERT INTO tenon_meta VALUES (2, 'production', 1, 0)"), /meta_singleton/)
  await assert.rejects(openSQLite(db, 'production'), status(503))
  assert.equal((await second.orm.select().from(sqlite.tenonMeta).get())?.envMode, 'sandbox')
  const tables = db.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all()
  const columns = db.prepare('SELECT name FROM pragma_table_info(?) ORDER BY name')
  assert.deepEqual(Object.fromEntries(tables.map(({ name }) => [name, columns.all(name).map(c => c.name)])), layout(sqlite))
  db.exec('UPDATE tenon_meta SET schema_version=2')
  await assert.rejects(openSQLite(db, 'sandbox'), status(503))
  db.exec('DELETE FROM tenon_meta')
  await assert.rejects(openSQLite(db, 'production'), status(503))
  assert.equal(db.prepare('SELECT * FROM tenon_meta').get(), undefined)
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
  assert.deepEqual(await runtime.orm.select().from(sqlite.users).get(), { ...user, passwordHash: null, disabledAt: null })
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
  const claim = db.prepare("INSERT INTO redeem_claims VALUES ('abc','u','w',1)")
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
  await contract(runtime)
})

test('D1 本地绑定幂等建表、环境隔离和批内行数断言回滚', async t => {
  const { getPlatformProxy } = await import('wrangler')
  const proxy = await getPlatformProxy<{ DB: D1Database }>({ persist: false, remoteBindings: false, envFiles: [] })
  t.after(() => proxy.dispose())
  const { DB } = proxy.env
  await openD1(DB, 'production')
  const db = await openD1(DB, 'production')
  await assert.rejects(openD1(DB, 'sandbox'), status(503))
  assert.equal((await db.orm.select().from(sqlite.tenonMeta).get())?.envMode, 'production')
  await contract(db)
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
      await assert.rejects(openPostgres(pool, 'production'), status(503))
      await db.transaction(async tx => {
        const [meta] = await tx.select().from(pg.tenonMeta).for('update')
        assert.equal(meta.envMode, 'sandbox')
      })
      await contract(db)
    } finally {
      await admin.query('DROP SCHEMA ' + schema + ' CASCADE')
    }
  } finally {
    await Promise.all([pool.end(), admin.end()])
  }
})
