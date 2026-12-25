import { extensions } from './extensions.ts'
import type { D1Database } from '@cloudflare/workers-types'
import { sql } from 'drizzle-orm'
import type { Reader } from './runtime.ts'

export type MigrationSpec = {
  id: string
  name: string
  check: { table: string; column: string }
  sql: string[]
} & ( // 可逆步骤必须附带按执行顺序排列的回退语句。现有历史回填只支持从备份恢复。
  { reversible: false } | { reversible: true; down: string[] }
)

export type Extension = {
  migrations: MigrationSpec[]
  sqlite?: string[]
  postgres?: string[]
  derivedTables?: string[]
  invalidReferences?: string[]
}
const steps: MigrationSpec[] = [
  {
    id: '0001_workspaces_version', name: '初始化工作区版本', reversible: false,
    check: { table: 'workspaces', column: 'version' },
    sql: ['ALTER TABLE workspaces ADD COLUMN version INTEGER NOT NULL DEFAULT 0'],
  },
  {
    id: '0002_roles_updated_at', name: '按创建时间回填角色更新时间', reversible: false,
    check: { table: 'roles', column: 'updated_at' },
    sql: ['ALTER TABLE roles ADD COLUMN updated_at BIGINT', 'UPDATE roles SET updated_at=created_at'],
  },
  {id:'0020_signup_origins', name:'注册来源分类',reversible:false,
    check:{table:'signup_origins',column:'referrer'},sql:[]},
  {id:'0032a_utm_term', name:'归因关键词类别',reversible:false,check:{table:'signup_origins',column:'term'},
    sql:["ALTER TABLE signup_origins ADD COLUMN term TEXT NOT NULL DEFAULT 'unknown'"]},
  {id:'0032b_utm_content', name:'归因素材类别',reversible:false,check:{table:'signup_origins',column:'content'},
    sql:["ALTER TABLE signup_origins ADD COLUMN content TEXT NOT NULL DEFAULT 'unknown'"]},
  {id:'0034b_audit_outcome',name:'操作结果、对象与耗时',reversible:false,
    check:{table:'audit_logs',column:'target_id'},sql:['ALTER TABLE audit_logs ADD COLUMN target_id TEXT',
      'ALTER TABLE audit_logs ADD COLUMN status TEXT','ALTER TABLE audit_logs ADD COLUMN duration_ms INTEGER']},
  {id:'0050_timeline_context',name:'业务时间线事件类型与本地对象编号',reversible:false,
    check:{table:'timeline_events',column:'context_json'},sql:['ALTER TABLE timeline_events ADD COLUMN context_json TEXT']},
  {
    id: '0080_identity', name: '独立认证账户与可撤销会话', reversible: false,
    check: { table: 'identity_accounts', column: 'provider_id' }, sql: [],
  },
  {
    id: '0081_identity_controls', name: '邀请与短期登录凭据', reversible: false,
    check: { table: 'identity_challenges', column: 'nonce_hash' }, sql: [],
  },
  {
    id: '0082_invitation_uses', name: '邀请码名额与暂停', reversible: false,
    check: { table: 'identity_invitations', column: 'used_count' },
    sql: [
      'ALTER TABLE identity_invitations ADD COLUMN max_uses INTEGER NOT NULL DEFAULT 1 CHECK(max_uses BETWEEN 1 AND 100)',
      'ALTER TABLE identity_invitations ADD COLUMN used_count INTEGER NOT NULL DEFAULT 0 CHECK(used_count BETWEEN 0 AND max_uses)',
      'ALTER TABLE identity_invitations ADD COLUMN disabled_at BIGINT',
      'UPDATE identity_invitations SET used_count=1 WHERE used_at IS NOT NULL',
    ],
  },
  { id:'0090_avatar', name:'账户头像', reversible:false,check:{table:'users',column:'avatar_id'},
    sql:['ALTER TABLE users ADD COLUMN avatar_id TEXT','ALTER TABLE users ADD COLUMN avatar_size INTEGER','ALTER TABLE users ADD COLUMN avatar_digest TEXT'] },
  ...extensions.flatMap(m => m.migrations),
]
export const migrations = steps.sort((a,b) => a.id.localeCompare(b.id))
export const recordMigrationSQL = 'INSERT INTO schema_migrations (id, name, applied_at) VALUES (?, ?, ?) ON CONFLICT (id) DO NOTHING'
export const recordMigrationPG = recordMigrationSQL.replace('?, ?, ?', '$1, $2, $3')
export const migrationValues = ({ id, name }: MigrationSpec) => [id, name, Date.now()] as const

export async function migrateD1(db: D1Database) {
  const records = []
  const checks = await db.batch(migrations.map(({ check }) =>
    db.prepare('SELECT 1 FROM pragma_table_info(?) WHERE name=?').bind(check.table, check.column)))
  let i = 0
  for (const migration of migrations) {
    const { table, column } = migration.check
    const exists = () => db.prepare('SELECT 1 FROM pragma_table_info(?) WHERE name=?').bind(table, column).first()
    const record = db.prepare(recordMigrationSQL).bind(...migrationValues(migration))
    if (!checks[i++]?.results.length) {
      // 补列与回填在同一批提交。并发启动时只在另一方确实已补列后继续。
      try {
        await db.batch([...migration.sql.map(stmt => db.prepare(stmt)), record])
        continue
      } catch (error) { if (!await exists()) throw error }
    }
    records.push(record)
  }
  if (records.length) await db.batch(records)
}

export async function inspectMigrations(rows: Reader, pg: boolean) {
  const ledger = await rows(pg
    ? sql`SELECT 1 FROM information_schema.tables WHERE table_schema=current_schema() AND table_name='schema_migrations'`
    : sql`SELECT 1 FROM sqlite_schema WHERE type='table' AND name='schema_migrations'`)
  const legacyMissingTable = !ledger.length
  const history = legacyMissingTable ? [] : await rows(sql`SELECT id, name, applied_at FROM schema_migrations ORDER BY id`)
  const applied = history.map(row => ({ id: String(row.id), name: String(row.name), appliedAt: Number(row.applied_at) }))
  const pending = []
  for (const { id, name, reversible, check: { table, column }, sql: statements } of migrations) {
    const exists = (await rows(pg
      ? sql`SELECT 1 FROM information_schema.columns WHERE table_schema=current_schema() AND table_name=${table} AND column_name=${column}`
      : sql`SELECT 1 FROM pragma_table_info(${table}) WHERE name=${column}`)).length > 0
    // 已有列但缺少记录时只登记，绝不重做回填。记录存在但列缺失时仍需修复。
    if (!exists || !applied.some(row => row.id === id))
      pending.push({ id, name, reversible, statements: exists ? [] : [...statements] })
  }
  return { applied, pending, known: migrations.length, legacyMissingTable }
}
