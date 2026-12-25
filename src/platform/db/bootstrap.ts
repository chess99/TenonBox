import type { D1Database } from '@cloudflare/workers-types'
import { getTableName } from 'drizzle-orm'
import type { getTableConfig as pgConfig } from 'drizzle-orm/pg-core'
import { getTableConfig, SQLiteSyncDialect } from 'drizzle-orm/sqlite-core'
import { HttpError } from '../storage.ts'
import { extensions } from './extensions.ts'
import { migrations, probes, migrationValues, recordMigrationSQL, version } from './migrations.ts'
import * as sqlite from './schema.sqlite.ts'

export type EnvMode = 'sandbox' | 'production'
type TableConfig = ReturnType<typeof getTableConfig> | ReturnType<typeof pgConfig>

const literal = (value: string) => "'" + value.replaceAll("'", "''") + "'"
const quote = (name: string) => '"' + name.replaceAll('"', '""') + '"'
const names = (columns: { name: string }[]) => '(' + columns.map(c => quote(c.name)).join(', ') + ')'

// 仅处理本版 Schema 使用的普通列、主外键、静态检查和列索引。按外键依赖建表，
// 避免依赖模块导出顺序。生成 SQL 的标识符只来自本地 Drizzle 定义。
export function createDDL(tables: TableConfig[], dialect: Pick<SQLiteSyncDialect, "sqlToQuery"> = new SQLiteSyncDialect()) {
  const statements: string[] = []
  const remaining = new Map(tables.map(t => [t.name, t]))
  function create(table: TableConfig) {
    if (!remaining.delete(table.name)) return
    const columns = table.columns.map(c => {
      if ((c.default !== undefined && c.default !== 0 && typeof c.default !== 'string') || c.isUnique || c.generated) throw new Error('未支持的列约束：' + c.name)
      return quote(c.name) + ' ' + c.getSQLType() + (c.notNull ? ' NOT NULL' : '') +
        (typeof c.default === 'string' ? ' DEFAULT ' + literal(c.default) : c.default === 0 ? ' DEFAULT 0' : '') + (c.primary ? ' PRIMARY KEY' : '')
    })
    if (table.uniqueConstraints.length) throw new Error('请使用唯一索引')
    for (const key of table.primaryKeys) columns.push('PRIMARY KEY ' + names(key.columns))
    for (const key of table.foreignKeys) {
      const ref = key.reference()
      const name = getTableName(ref.foreignTable)
      const parent = remaining.get(name)
      if (parent) create(parent)
      columns.push('FOREIGN KEY ' + names(ref.columns) + ' REFERENCES ' + quote(name) + names(ref.foreignColumns) +
        (key.onDelete ? ' ON DELETE ' + key.onDelete : ''))
    }
    for (const check of table.checks) {
      const expr = dialect.sqlToQuery(check.value)
      if (expr.params.length) throw new Error('建表约束必须为静态表达式')
      columns.push('CONSTRAINT ' + quote(check.name) + ' CHECK (' + expr.sql + ')')
    }
    const name = quote(table.name)
    statements.push('CREATE TABLE IF NOT EXISTS ' + name + ' (' + columns.join(', ') + ')')
    for (const { config } of table.indexes) {
      if (!config.name || config.where) throw new Error('仅支持具名的普通列索引')
      const fields = config.columns.map(c => {
        if (!('name' in c) || !c.name) throw new Error('索引缺少列名')
        return { name: c.name }
      })
      statements.push('CREATE ' + (config.unique ? 'UNIQUE ' : '') + 'INDEX IF NOT EXISTS ' +
        quote(config.name) + ' ON ' + name + names(fields))
    }
  }
  create(remaining.get('tenon_meta')!)
  for (const table of remaining.values()) create(table)
  return statements
}

export const [metaDDL, ...sqliteDDL] = createDDL(Object.values(sqlite).map(getTableConfig))
sqliteDDL.push(...extensions.flatMap(ext => Object.values(ext.sqlite ?? {})))
export { version }
// 限流表与用户表可识别已初始化的应用库。环境标识丢失时拒绝重新认领。
export const insertMeta = 'INSERT INTO tenon_meta (id, env_mode, schema_version, updated_at)'
export const seed = `${insertMeta} SELECT 1, ?, ?, ?
  WHERE NOT EXISTS (SELECT 1 FROM sqlite_schema WHERE type='table' AND name IN ('tenon_limits', 'users'))
  ON CONFLICT (id) DO NOTHING`
export const read = 'SELECT env_mode, schema_version FROM tenon_meta WHERE id = 1'

export function ensureEnvMode(envMode: EnvMode, meta: unknown) {
  if (!meta || typeof meta !== 'object' || !('env_mode' in meta) || meta.env_mode !== envMode)
    throw new HttpError(503, '数据库环境不匹配，请为沙盒和生产使用不同的数据库')
  if (!('schema_version' in meta) || meta.schema_version !== version)
    throw new HttpError(503, '数据库结构版本不匹配')
}

// D1 只能在 batch 结束前确认行数。视图没有物理记录，断言失败只产生一种专用错误。
// 维护工作区序号时不变更全局配置版本，互不相关的工作区无需把此序号用作写入条件。
const d1Infra = {
  tenon_assert: 'CREATE VIEW IF NOT EXISTS tenon_assert AS SELECT 0 AS expected, 0 AS actual WHERE 0',
  tenon_assert_rows: `CREATE TRIGGER IF NOT EXISTS tenon_assert_rows INSTEAD OF INSERT ON tenon_assert
    WHEN NEW.actual <> NEW.expected BEGIN SELECT RAISE(ABORT, 'tenon_batch_count'); END`,
  ...Object.fromEntries(['INSERT', 'UPDATE', 'DELETE'].map(action => {
    const name = 'tenon_workspace_' + action.toLowerCase()
    return [name, `CREATE TRIGGER IF NOT EXISTS ${name} AFTER ${action} ON workspaces BEGIN
      UPDATE tenon_meta SET workspace_revision=workspace_revision+1 WHERE id=1;
    END`]
  })),
}
const d1DDL = [...sqliteDDL, ...Object.values(d1Infra)]

// 已安装模块由构建时的 schema 注册表确定。生产连接只读一次元数据，缺失时拒绝启动。
const expectedTables = Object.values(sqlite).map(t => literal(getTableName(t)))
const expectedIds = migrations.map(m => literal(m.id))
const infraNames = [...Object.keys(d1Infra), ...extensions.flatMap(ext => Object.keys(ext.sqlite ?? {}))].map(literal)
const checkD1 = `SELECT env_mode, schema_version,
  (SELECT count(*) FROM sqlite_schema WHERE type='table' AND name IN (${expectedTables.join(',')})) AS installed,
  (SELECT count(*) FROM sqlite_schema WHERE type IN ('view','trigger','index') AND name IN (${infraNames.join(',')})) AS infrastructure,
  (SELECT count(*) FROM schema_migrations WHERE id IN (${expectedIds.join(',')})) AS applied
  FROM tenon_meta WHERE id=1`

export class MissingSchema extends HttpError {
  constructor() { super(503, '数据库尚未完成迁移') }
}

export async function verifyD1(db: D1Database, mode: EnvMode) {
  const row = await db.prepare(checkD1).first().catch((error: unknown) => {
    if (error instanceof Error && error.message.includes('no such table')) throw new MissingSchema()
    throw error
  })
  ensureEnvMode(mode, row)
  if (row?.infrastructure !== infraNames.length || row.installed !== expectedTables.length || row?.applied !== expectedIds.length)
    throw new MissingSchema()
}

// 交由 Wrangler 在部署阶段执行。环境不符时由 CHECK 约束中止，避免接管已有库。
export function d1Schema(mode: EnvMode) {
  const records = migrations.map(m => `(${literal(m.id)},${literal(m.name)},unixepoch()*1000)`)
  return [
    metaDDL,
    `${insertMeta} SELECT 1, ${literal(mode)}, ${version}, unixepoch()*1000
      WHERE NOT EXISTS (SELECT 1 FROM sqlite_schema WHERE type='table' AND name IN ('tenon_limits','users'))
      ON CONFLICT(id) DO NOTHING`,
    `${insertMeta} SELECT 2, ${literal(mode)}, ${version}, 0
      WHERE NOT EXISTS (SELECT 1 FROM tenon_meta WHERE id=1 AND env_mode=${literal(mode)} AND schema_version=${version})`,
    ...d1DDL, ...probes,
    `INSERT INTO schema_migrations(id,name,applied_at) VALUES ${records.join(',')} ON CONFLICT(id) DO NOTHING`,
  ].join(';\n') + ';\n'
}

export async function bootstrapD1(db: D1Database, mode: EnvMode) {
  // 先原子认领环境，校验成功后才允许创建业务表。中断后可安全重试。
  const result = await db.batch([db.prepare(metaDDL), db.prepare(seed).bind(mode, version, Date.now()), db.prepare(read)])
  ensureEnvMode(mode, result[2]?.results[0])
  await db.batch(d1DDL.map(statement => db.prepare(statement)))
  await db.batch([...probes.map(query => db.prepare(query)),
    ...migrations.map(m => db.prepare(recordMigrationSQL).bind(...migrationValues(m)))])
}
