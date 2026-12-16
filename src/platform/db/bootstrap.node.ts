import type { DatabaseSync } from 'node:sqlite'
import type { Pool } from 'pg'
import { additions, ensureEnvMode, extend, insertMeta, metaDDL, read, seed, sqliteDDL, version, type EnvMode } from './bootstrap.ts'

const pgSeed = `${insertMeta} SELECT 1, $1, $2, $3
  WHERE NOT EXISTS (SELECT 1 FROM information_schema.tables
    WHERE table_schema = current_schema() AND table_name IN ('tenon_limits', 'users'))
  ON CONFLICT (id) DO NOTHING`

export function bootstrapSQLite(db: DatabaseSync, mode: EnvMode) {
  db.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;')
  db.exec('BEGIN IMMEDIATE')
  try {
    db.exec(metaDDL)
    db.prepare(seed).run(mode, version, Date.now())
    ensureEnvMode(mode, db.prepare(read).get())
    for (const statement of sqliteDDL) db.exec(statement)
    for (const addition of additions) {
      const [table, field] = addition
      if (!db.prepare('SELECT 1 FROM pragma_table_info(?) WHERE name=?').get(table, field))
        for (const stmt of extend(addition)) db.exec(stmt)
    }
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

export async function bootstrapPostgres(pool: Pool, mode: EnvMode, [meta, ...ddl]: string[]) {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await client.query('SELECT pg_advisory_xact_lock(20261216)')
    await client.query(meta)
    await client.query(pgSeed, [mode, version, Date.now()])
    ensureEnvMode(mode, (await client.query(read)).rows[0])
    await client.query(ddl.join(';\n'))
    for (const addition of additions) {
      const [table, field] = addition
      const existing = await client.query('SELECT 1 FROM information_schema.columns WHERE table_schema=current_schema() AND table_name=$1 AND column_name=$2', [table, field])
      if (!existing.rowCount) for (const stmt of extend(addition)) await client.query(stmt)
    }
    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }
}
