import { mysqlStore } from './mysql.ts'
import { tursoStore } from './turso.ts'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { cas, createLimits, createState, limit, prune, seed, select, type Snapshot, type Store } from './storage.ts'

export function sqliteStore(directory: string): Store {
  if (directory !== ':memory:') mkdirSync(directory, { recursive: true, mode: 0o700 })
  const db = new DatabaseSync(directory === ':memory:' ? directory : resolve(directory, 'tenon.sqlite'))
  db.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL;')
  for (const sql of [createState, seed, createLimits]) db.exec(sql)
  const read = db.prepare(select)
  const write = db.prepare(cas)
  const hit = db.prepare(limit)
  const cleanup = db.prepare(prune)
  return {
    async load() { return read.get() as Snapshot },
    async save(version, body) { return write.run(body, version).changes === 1 },
    async count(key, until) {
      if (Math.random() < 0.03) cleanup.run(Date.now())
      return Number(hit.get(key, until)!.hits)
    },
    async close() { db.close() },
  }
}

export async function postgresStore(connectionString: string): Promise<Store> {
  const { Pool } = await import('pg')
  const db = new Pool({ connectionString, max: 5, connectionTimeoutMillis: 8000 })
  db.on('error', () => console.error('数据库连接中断'))
  // PG 的 CREATE TABLE IF NOT EXISTS 在首次并发建表时仍可能发生目录冲突。
  const client = await db.connect()
  try {
    await client.query('BEGIN')
    await client.query('SELECT pg_advisory_xact_lock(20261216)')
    for (const sql of [createState, seed, createLimits]) await client.query(sql)
    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally { client.release() }
  function params(sql: string) {
    let i = 0
    return sql.replaceAll('?', () => '$' + ++i)
  }
  return {
    async load() { return (await db.query<Snapshot>(select)).rows[0] },
    async save(version, body) { return (await db.query(params(cas), [body, version])).rowCount === 1 },
    async count(key, until) {
      if (Math.random() < 0.03) await db.query(params(prune), [Date.now()])
      return (await db.query(params(limit), [key, until])).rows[0].hits
    },
    async close() { await db.end() },
  }
}

export function localStore(env: NodeJS.ProcessEnv) {
  const connection = env.DATABASE_URL ?? env.TURSO_DATABASE_URL
  if (!connection) return sqliteStore(env.TENON_DATA_DIR || '.data')
  if (!URL.canParse(connection)) throw new Error('数据库连接串无效')
  const url = new URL(connection)
  switch (url.protocol) {
    case 'postgres:':
    case 'postgresql:': return postgresStore(connection)
    case 'mysql:': return mysqlStore(url, env.MYSQL_CA, env.MYSQL_SERVER_PUBLIC_KEY)
    case 'libsql:':
    case 'https:':
    case 'http:': return tursoStore(connection, env.TURSO_AUTH_TOKEN)
    default: throw new Error('数据库协议不支持')
  }
}
