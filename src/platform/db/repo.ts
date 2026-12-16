import { getTableName, sql, type SQL } from 'drizzle-orm'
import { getTableConfig } from 'drizzle-orm/sqlite-core'
import * as schema from './schema.sqlite.ts'
import { HttpError } from '../storage.ts'
import type { Reader, RelationalDb, Row, Unit, Write } from './runtime.ts'

export type Table = keyof typeof schema
const table = (key: Table) => sql.identifier(getTableName(schema[key]))
const layouts = new Map(Object.entries(schema).map(([key, value]) => [key, getTableConfig(value).columns]))
export const columns = (key: Table) => layouts.get(key)!
export const names = (fields: string[]) => sql.join(fields.map(k => sql.identifier(k)), sql`, `)
export function insert(key: Table, row: Row) {
  const fields = Object.keys(row)
  return sql`INSERT INTO ${table(key)} (${names(fields)}) VALUES (${sql.join(fields.map(k => sql`${row[k]}`), sql`, `)})`
}

// 驱动的原始 bigint、布尔值在数据库边界统一。业务层的可选字段省略 NULL。
export function decode(row: Row) {
  const result: Row = {}
  for (const [field, value] of Object.entries(row)) {
    if (value == null || field === 'workspace_id') continue
    const key = field.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase())
    if (key.endsWith('Json')) result[key.slice(0, -4)] = JSON.parse(String(value))
    else if (['enabled', 'read', 'verified', 'refunded', 'member'].includes(key)) result[key] = Boolean(value)
    else result[key] = /(_at|period_start|period_end|until_ms)$/.test(field) ? Number(value) : value
  }
  return result
}

function encode(key: Table, data: Row) {
  const row: Row = {}
  for (const { name } of columns(key)) {
    const field = name.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase())
    const json = field.endsWith('Json')
    const value = data[json ? field.slice(0, -4) : field]
    if (field === 'workspaceId' && value === undefined) continue
    row[name] = value === undefined ? null : json ? JSON.stringify(value) : value
  }
  return row
}

const keys: Partial<Record<Table, string[]>> = {
  sessions: ['digest'], verificationCodes: ['digest'], idempotencyReceipts: ['key'], appConfig: ['key'],
  redeemCodes: ['code'], userRoles: ['role_id', 'user_id'], taskHolds: ['task_id', 'batch_id'],
  redeemClaims: ['code', 'user_id'], workspaceMembers: ['workspace_id', 'user_id'],
}
type Entry = { key: Table; row: Row; pk: string[] }
export class Changes {
  entries = new Map<string, Entry>()
  add(key: Table, data: object) {
    const row = encode(key, data as Row)
    const pk = keys[key] ?? ['id']
    this.entries.set(JSON.stringify([key, ...pk.map(k => row[k])]), { key, row, pk })
  }
  // 只对已选中的实体生成列级变更。子表先删、父表先插。
  diff(next: Changes, now: number, workspace: Map<string, string>) {
    const updates: Write[] = [], deletes: Write[] = []
    for (const [id, { key, row, pk }] of this.entries) {
      const where = sql.join(pk.map(k => sql`${sql.identifier(k)} = ${row[k]}`), sql` AND `)
      const after = next.entries.get(id)?.row
      if (!after) {
        deletes.unshift({ query: sql`DELETE FROM ${table(key)} WHERE ${where}`, expected: 1 })
        continue
      }
      const changed = Object.keys(row).filter(k => row[k] !== after[k])
      if (!changed.length) continue
      if ('status' in row) where.append(sql` AND status = ${row.status}`)
      if (key === 'roles') where.append(sql` AND revision = ${row.revision}`)
      if (key === 'redeemCodes') where.append(sql` AND used_count < limit_count AND expires_at > ${now}`)
      if (key === 'creditBatches') {
        const debit = Number(row.remaining) - Number(after.remaining)
        if (debit > 0) where.append(sql` AND remaining >= ${debit}`)
        where.append(sql` AND remaining = ${row.remaining} AND spent = ${row.spent}`)
      }
      const set = changed.map(k => sql`${sql.identifier(k)} = ${after[k]}`)
      updates.push({ query: sql`UPDATE ${table(key)} SET ${sql.join(set, sql`, `)} WHERE ${where}`, expected: 1 })
    }
    const parents: Write[] = [], additions: Write[] = []
    for (const [id, { key, row }] of next.entries) {
      if (this.entries.has(id)) continue
      if (row.workspace_id === undefined && columns(key).some(c => c.name === 'workspace_id'))
        row.workspace_id = workspace.get(String(row.user_id)) ?? null
      const list = ['users', 'workspaces', 'workspaceMembers', 'plans', 'subscriptions'].includes(key) ? parents : additions
      list.push({ query: insert(key, row), expected: 1 })
    }
    // 新订阅须先于引用它的已有订单更新。
    return [...deletes, ...parents, ...updates, ...additions]
  }
}

export class Repo {
  rows: Reader
  pg: boolean
  writes: Write[] = []
  constructor(rows: Reader, pg: boolean) { this.rows = rows; this.pg = pg }
  async list<T>(key: Table, tail: SQL, fields = sql`*`): Promise<T[]> {
    const rows = await this.rows(sql`SELECT ${fields} FROM ${table(key)} ${tail}`)
    return rows.map(r => decode(r) as T)
  }
  json(column: string, field: string) {
    return this.pg ? sql`(${sql.identifier(column)}::jsonb ->> ${field}::text)` :
      sql`json_extract(${sql.identifier(column)}, ${'$.' + field})`
  }
}

class Conflict extends Error {}
async function optimistic<T>(db: Extract<RelationalDb, { kind: 'd1' }>, run: (unit: Unit) => Promise<T>) {
  // D1 无交互事务。读集可能包含空结果、聚合及跨表权限，须同时防止幻读。
  // 元数据仅保存单调递增时间戳。所有业务批次在第一条语句校验读窗口。
  const version = async () => (await db.rows(sql`SELECT updated_at FROM tenon_meta WHERE id=1`))[0].updated_at
  const start = await version()
  let committed = false, writing = false
  try {
    const result = await run({ rows: db.rows, async apply(writes) {
      const stamp = Math.max(Date.now(), Number(start) + 1)
      const query = sql`UPDATE tenon_meta SET updated_at=${stamp} WHERE id=1 AND updated_at=${start}`
      writing = true
      await db.atomic([{ query, expected: 1 }, ...writes])
      committed = true
    } })
    if (!committed && start !== await version()) throw new Conflict()
    return result
  } catch (error) {
    // 批量请求没有明确返回时，不能假设失败后可以安全重发。
    if (!committed && !(error instanceof Conflict) && (error instanceof HttpError || !writing)
        && start !== await version()) throw new Conflict()
    throw error
  }
}

export async function access<T>(db: RelationalDb, work: (repo: Repo) => Promise<T>): Promise<T> {
  const run = async (tx: Unit) => {
    const repo = new Repo(tx.rows, db.kind === 'postgres')
    const result = await work(repo)
    if (repo.writes.length) await tx.apply(repo.writes)
    return result
  }
  for (let attempt = 0; ; attempt++) {
    try { return await (db.kind === 'd1' ? optimistic(db, run) : db.unit(run)) }
    catch (error) {
      let cause: unknown = error
      while (cause instanceof Error && cause.cause) cause = cause.cause
      const code = cause instanceof Error && 'code' in cause ? cause.code : ''
      const unique = code === '23505' || (cause instanceof Error && /UNIQUE constraint failed/.test(cause.message))
      if (attempt < 12 && (error instanceof Conflict || code === '40001' || code === '40P01' ||
          (db.kind === 'postgres' && unique && attempt < 2))) {
        await new Promise(resolve => setTimeout(resolve, Math.random() * (attempt + 1) * 10))
        continue
      }
      if (unique || error instanceof Conflict || code === '40001') throw new HttpError(409, '记录已变化，请重试')
      throw error
    }
  }
}
