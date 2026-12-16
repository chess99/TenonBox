import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto'
import { readFile, realpath, writeFile } from 'node:fs/promises'
import { dirname, resolve, sep } from 'node:path'
import { localStore } from './local.ts'
import { DatabaseSync } from 'node:sqlite'
import { getTableName, sql } from 'drizzle-orm'
import { getTableConfig } from 'drizzle-orm/sqlite-core'
import * as schema from './db/schema.sqlite.ts'
import { bootstrapSQLite } from './db/bootstrap.node.ts'
import { createDDL, ensureEnvMode, type EnvMode } from './db/bootstrap.ts'
import { access, columns, insert, type Table } from './db/repo.ts'
import { sqliteQuery, type RelationalDb, type Row } from './db/runtime.ts'

const signature = Buffer.from('TENONDB2')
type Archive = { createdAt: number; version: number; mode: EnvMode; tables: Record<string, Row[]> }
const keys = new Map(Object.entries(schema).map(([key, t]) => [getTableName(t) as string, key as Table]))
const tables = createDDL(Object.values(schema).map(getTableConfig))
  .flatMap(ddl => /^CREATE TABLE IF NOT EXISTS "([a-z_]+)"/.exec(ddl)?.slice(1) ?? [])

class ArchiveError extends Error {}
function ensure(condition: unknown, message: string): asserts condition {
  if (!condition) throw new ArchiveError(message)
}

// 备份是唯一遍历全部表的路径。按依赖排序，跨方言统一整数和布尔值。
export function snapshot(db: RelationalDb) {
  return access(db, async repo => {
    const data: Record<string, Row[]> = {}
    for (const table of tables) {
      const rows = await repo.rows(sql`SELECT * FROM ${sql.identifier(table)}`)
      const fields = columns(keys.get(table)!)
      for (const row of rows) for (const c of fields) {
        if (row[c.name] == null) continue
        if (c.dataType === 'boolean') row[c.name] = Boolean(row[c.name])
        if (c.dataType === 'number') row[c.name] = Number(row[c.name])
      }
      data[table] = rows
    }
    return data
  })
}

function inspect(archive: Archive) {
  const invalid = '备份数据不完整或引用无效'
  ensure(archive && Number.isSafeInteger(archive.createdAt) && archive.createdAt > 0 && archive.version === 2, invalid)
  const { mode, tables: data } = archive
  ensure((mode === 'sandbox' || mode === 'production') && data && Object.keys(data).length === tables.length, invalid)
  ensure(data.tenon_meta?.length === 1 && data.tenon_meta[0].id === 1, invalid)
  ensureEnvMode(mode, data.tenon_meta[0])
  const db = new DatabaseSync(':memory:')
  try {
    bootstrapSQLite(db, mode)
    db.exec('DELETE FROM tenon_meta')
    for (const table of tables) {
      const key = keys.get(table)!
      const fields = columns(key)
      ensure(Array.isArray(data[table]), invalid)
      for (const row of data[table]) {
        // 早期关系快照没有工作区版本。仅补缺列，显式空值或非法版本仍须拒绝。
        if (row && table === 'workspaces') {
          if (!Object.hasOwn(row, 'version')) row.version = 0
          ensure(Number.isSafeInteger(row.version) && Number(row.version) >= 0, invalid)
        }
        ensure(row && Object.keys(row).length === fields.length, invalid)
        for (const c of fields) {
          const value = row[c.name]
          ensure(value === null ? !c.notNull : typeof value === c.dataType, invalid)
          if (typeof value === 'number') ensure(Number.isSafeInteger(value), invalid)
          if (typeof value === 'string' && c.name.endsWith('_json')) JSON.parse(value)
          if (value != null && c.enumValues) ensure(c.enumValues.includes(String(value)), invalid)
        }
        const stmt = sqliteQuery(insert(key, row))
        db.prepare(stmt.sql).run(...stmt.params)
      }
    }
    for (const table of tables) {
      const fields = columns(keys.get(table)!)
      if (fields.some(c => c.name === 'workspace_id') && fields.some(c => c.name === 'user_id') && table !== 'audit_logs')
        ensure(!db.prepare(`SELECT 1 FROM "${table}" t WHERE NOT EXISTS
          (SELECT 1 FROM workspace_members m WHERE m.user_id=t.user_id AND m.workspace_id=t.workspace_id) LIMIT 1`).get(), invalid)
    }
    for (const query of [
      "SELECT 1 FROM users u WHERE (SELECT COUNT(*) FROM workspaces w WHERE w.kind='personal' AND w.owner_user_id=u.id)<>1",
      "SELECT 1 FROM workspaces w WHERE NOT EXISTS (SELECT 1 FROM workspace_members m WHERE m.workspace_id=w.id AND m.user_id=w.owner_user_id AND m.role='owner')",
      'SELECT 1 FROM task_holds h JOIN tasks t ON h.task_id=t.id JOIN credit_batches b ON h.batch_id=b.id WHERE t.workspace_id<>b.workspace_id', // @only ai
      'SELECT 1 FROM tasks t WHERE cost<>(SELECT COALESCE(SUM(amount),0) FROM task_holds h WHERE h.task_id=t.id)', // @only ai
      'SELECT 1 FROM redeem_codes c WHERE used_count<>(SELECT COUNT(*) FROM redeem_claims r WHERE r.code=c.code)', // @only billing
      'SELECT 1 FROM approvals a JOIN agent_tokens t ON a.agent_id=t.id WHERE a.user_id<>t.user_id OR a.workspace_id<>t.workspace_id', // @only agents
      'SELECT 1 FROM credit_batches b JOIN orders o ON b.order_id=o.id WHERE b.workspace_id<>o.workspace_id', // @only billing
      'SELECT 1 FROM submissions s JOIN orders o ON s.order_id=o.id WHERE s.workspace_id<>o.workspace_id', // @only showcase
      'SELECT 1 FROM orders o JOIN subscriptions s ON o.subscription_id=s.id WHERE s.workspace_id<>o.workspace_id', // @only billing
      "SELECT 1 FROM orders o WHERE commission_json IS NOT NULL AND NOT EXISTS (SELECT 1 FROM users u WHERE u.id=json_extract(o.commission_json,'$.userId'))", // @only billing
    ]) ensure(!db.prepare(query + ' LIMIT 1').get(), invalid)
  } catch { throw new ArchiveError(invalid) }
  finally { db.close() }
  return { mode }
}

function derive(password: string, salt: Buffer) {
  ensure(password.length >= 16, '请通过 TENON_BACKUP_PASSWORD 提供至少 16 个字符的独立备份口令')
  return scryptSync(password, salt, 32, { N: 65536, r: 8, p: 1, maxmem: 128 * 1024 * 1024 })
}

export async function backup(store: RelationalDb, password: string) {
  const data = await snapshot(store)
  ensure(tables.some(t => t !== 'tenon_meta' && t !== 'tenon_limits' && data[t].length), '数据库为空，没有可备份的应用数据')
  const archive: Archive = { tables: data, version: 2, mode: store.mode, createdAt: Date.now() }
  inspect(archive)
  const salt = randomBytes(16)
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', derive(password, salt), iv)
  const header = Buffer.concat([signature, salt, iv])
  cipher.setAAD(header)
  const body = Buffer.concat([cipher.update(JSON.stringify(archive)), cipher.final()])
  return Buffer.concat([header, cipher.getAuthTag(), body])
}

export function verify(bytes: Buffer, password: string): Archive {
  ensure(bytes.length > 52 && bytes.subarray(0, 8).equals(signature), '快照格式不受支持')
  const key = derive(password, bytes.subarray(8, 24))
  const decoder = createDecipheriv('aes-256-gcm', key, bytes.subarray(24, 36))
  decoder.setAAD(bytes.subarray(0, 36))
  decoder.setAuthTag(bytes.subarray(36, 52))
  let archive: Archive
  try {
    const plain = Buffer.concat([decoder.update(bytes.subarray(52)), decoder.final()])
    archive = JSON.parse(plain.toString('utf8'))
  } catch { throw new ArchiveError('快照损坏或备份口令不正确') }
  inspect(archive)
  return archive
}

export async function restore(store: RelationalDb, archive: Archive, sandbox: boolean, preserveAgents = false) {
  const { mode } = inspect(archive)
  ensure(mode === (sandbox ? 'sandbox' : 'production') && mode === store.mode, '恢复环境与快照不一致')
  ensure(store.kind !== 'd1', '恢复命令需要本机 SQLite 或 PostgreSQL 连接')
  await store.unit(async tx => {
    if (store.kind === 'postgres')
      await tx.rows(sql`LOCK TABLE ${sql.join(tables.map(t => sql.identifier(t)), sql`, `)} IN ACCESS EXCLUSIVE MODE`)
    ensureEnvMode(mode, (await tx.rows(sql`SELECT * FROM tenon_meta WHERE id=1`))[0])
    for (const table of tables) {
      if (table === 'tenon_meta') continue
      ensure(!(await tx.rows(sql`SELECT 1 FROM ${sql.identifier(table)} LIMIT 1`)).length, '目标库已有数据，已取消恢复')
    }
    const now = Date.now()
    for (const table of tables) {
      if (['sessions', 'verification_codes', 'tenon_meta'].includes(table)) continue
      for (const original of archive.tables[table]) {
        const row = { ...original }
        if (table === 'agent_tokens' && !preserveAgents) row.revoked_at ??= now
        await tx.apply([{ query: insert(keys.get(table)!, row), expected: 1 }])
      }
    }
    await tx.apply([{ query: sql`UPDATE tenon_meta SET updated_at=${now} WHERE id=1`, expected: 1 }])
  })
}

async function main([command, path, ...options]: string[]) {
  ensure(['backup', 'verify', 'restore'].includes(command) && path &&
    (!options.length || (command === 'restore' && options.length === 1 && options[0] === '--preserve-agents')),
  '用法 npm run db -- backup|verify|restore <快照文件> [--preserve-agents]')
  const password = process.env.TENON_BACKUP_PASSWORD || ''
  ensure(password.length >= 16, '请提供至少 16 个字符的 TENON_BACKUP_PASSWORD')
  let store: RelationalDb | undefined
  try {
    let bytes: Buffer
    if (command === 'backup') {
      const parent = await realpath(dirname(resolve(path)))
      for (const dir of ['public', 'dist/client', 'src']) {
        const root = resolve(dir)
        ensure(parent !== root && !parent.startsWith(root + sep), '禁止将备份保存到公开资源或源代码目录')
      }
      store = await localStore(process.env)
      bytes = await backup(store, password)
      await writeFile(path, bytes, { mode: 0o600, flag: 'wx', flush: true })
    } else bytes = await readFile(path)
    const archive = verify(bytes, password)
    const { mode } = inspect(archive)
    if (command === 'restore') {
      const sandbox = process.env.TENON_SANDBOX === 'true'
      ensure(mode === (sandbox ? 'sandbox' : 'production'), '恢复环境与快照不一致')
      store = await localStore(process.env)
      await restore(store, archive, sandbox, options.includes('--preserve-agents'))
    }
    console.log(JSON.stringify({ ok: true, command, mode, sourceVersion: archive.version, createdAt: archive.createdAt }))
  } finally { await store?.close?.() }
}

if (import.meta.main) {
  main(process.argv.slice(2)).catch(error => {
    const reason = error instanceof ArchiveError ? error.message :
      error?.code === 'EEXIST' ? '目标文件已存在，未覆盖' : '操作失败，请检查文件路径、权限及数据库连接'
    console.error(JSON.stringify({ ok: false, error: reason }))
    process.exitCode = 1
  })
}
