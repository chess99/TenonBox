import type { DatabaseSync } from 'node:sqlite'
import type { Pool } from 'pg'
import { ensureEnvMode, insertMeta, metaDDL, read, seed, sqliteDDL, version, type EnvMode } from './bootstrap.ts'
import { migrations, migrationValues, recordMigrationPG, recordMigrationSQL } from './migrations.ts'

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
    const record = db.prepare(recordMigrationSQL)
    for (const migration of migrations) {
      const { table, column } = migration.check
      if (!db.prepare('SELECT 1 FROM pragma_table_info(?) WHERE name=?').get(table, column))
        for (const stmt of migration.sql) db.exec(stmt)
      record.run(...migrationValues(migration))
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
    for (const migration of migrations) {
      const { table, column } = migration.check
      const existing = await client.query('SELECT 1 FROM information_schema.columns WHERE table_schema=current_schema() AND table_name=$1 AND column_name=$2', [table, column])
      if (!existing.rowCount) for (const stmt of migration.sql) await client.query(stmt)
      await client.query(recordMigrationPG, [...migrationValues(migration)])
    }
    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }
}
