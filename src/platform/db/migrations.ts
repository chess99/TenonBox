import { getTableColumns, getTableName, sql } from 'drizzle-orm'
import { tableOwners } from '../../contracts/modules.ts'
import { extensions } from './extensions.ts'
import * as schema from './schema.sqlite.ts'
import type { Reader } from './runtime.ts'

export type Extension = {
  module: string
  version: number
  name: string
  sqlite?: Record<string, string>
  postgres?: string[]
  derivedTables?: string[]
  invalidReferences?: string[]
}

export const version = 2
const layouts = Object.values(schema).map(table => ({
  table: getTableName(table) as string,
  columns: Object.values(getTableColumns(table)).map(c => c.name),
}))

// 每个模块独立登记结构基线。禁止凭某个列的存在猜测和改写数据。
export const migrations = [{ module: 'core', version, name: '账户与站点' }, ...extensions].map(entry => ({
  id: entry.module + '.v' + entry.version,
  name: entry.name,
  tables: layouts.filter(({ table }) => (tableOwners.get(table) ?? 'core') === entry.module),
})).sort((a, b) => a.id.localeCompare(b.id))

if (new Set(migrations.map(m => m.id)).size !== migrations.length ||
    migrations.reduce((n, m) => n + m.tables.length, 0) !== layouts.length) throw new Error('数据表与模块迁移登记不一致')

export const recordMigrationSQL = 'INSERT INTO schema_migrations (id, name, applied_at) VALUES (?, ?, ?) ON CONFLICT (id) DO NOTHING'
export const recordMigrationPG = recordMigrationSQL.replace('?, ?, ?', '$1, $2, $3')
export const migrationValues = ({ id, name }: typeof migrations[number]) => [id, name, Date.now()] as const

// 部署时先让数据库解析全部字段，不取业务行。缺列时拒绝为漂移的结构登记版本。
const quote = (name: string) => '"' + name.replaceAll('"', '""') + '"'
export const probes = layouts.map(({ table, columns }) =>
  'SELECT ' + columns.map(c => 't.' + quote(c)).join(',') + ' FROM ' + quote(table) + ' t WHERE 1=0')

export async function inspectMigrations(rows: Reader, pg: boolean) {
  const fields = await rows(pg
    ? sql`SELECT table_name, column_name FROM information_schema.columns WHERE table_schema=current_schema()`
    : sql`SELECT s.name AS table_name, p.name AS column_name FROM sqlite_schema s
        JOIN pragma_table_info(s.name) p WHERE s.type='table' AND s.name NOT GLOB 'sqlite_*'`)
  const current = new Map<string, Set<string>>()
  for (const { table_name, column_name } of fields) {
    const name = String(table_name)
    if (!current.has(name)) current.set(name, new Set())
    current.get(name)!.add(String(column_name))
  }
  const history = current.has('schema_migrations')
    ? await rows(sql`SELECT id,name,applied_at FROM schema_migrations ORDER BY id`) : []
  const applied = history.map(row => ({ id: String(row.id), name: String(row.name), appliedAt: Number(row.applied_at) }))
  const pending = []
  for (const { id, name, tables } of migrations) {
    const missingTables = tables.filter(t => !current.has(t.table)).map(t => t.table)
    const missingColumns = tables.flatMap(({ table, columns }) => current.has(table)
      ? columns.filter(col => !current.get(table)!.has(col)).map(col => table + '.' + col) : [])
    if (missingTables.length || missingColumns.length || !applied.some(row => row.id === id))
      pending.push({ id, name, missingTables, missingColumns })
  }
  return { applied, pending, known: migrations.length }
}
