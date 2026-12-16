// 每次业务事务仅替换一个版本。多个实例同时读到旧版本，只有一个能提交。
export type Snapshot = { version: number; body: string }
export interface Store {
  policy?: { adminEmail?: string; channels: string[] }
  load(): Promise<Snapshot>
  save(version: number, body: string): Promise<boolean>
  count(key: string, until: number): Promise<number>
  close?(): Promise<void>
}

export const createState = 'CREATE TABLE IF NOT EXISTS tenon_state (id INTEGER PRIMARY KEY, version INTEGER NOT NULL, body TEXT NOT NULL)'
export const seed = "INSERT INTO tenon_state (id,version,body) VALUES (1,0,'') ON CONFLICT(id) DO NOTHING"
export const createLimits = 'CREATE TABLE IF NOT EXISTS tenon_limits (id TEXT PRIMARY KEY, hits INTEGER NOT NULL, until_ms BIGINT NOT NULL)'
export const select = 'SELECT version,body FROM tenon_state WHERE id=1'
export const cas = 'UPDATE tenon_state SET body=?,version=version+1 WHERE id=1 AND version=?'
export const limit = 'INSERT INTO tenon_limits (id,hits,until_ms) VALUES (?,1,?) ON CONFLICT(id) DO UPDATE SET hits=tenon_limits.hits+1 RETURNING hits'
export const prune = 'DELETE FROM tenon_limits WHERE until_ms < ?'

type D1Statement = {
  bind(...values: (string | number)[]): D1Statement
  first<T>(): Promise<T | null>
  run(): Promise<{ meta: { changes: number } }>
}
export type Database = {
  prepare(sql: string): D1Statement
  batch(statements: D1Statement[]): Promise<{ results: unknown[]; meta: { changes: number } }[]>
}

// D1 同批语句在一个事务内执行。独立的随机标记使 CAS 失败的批次不会替换赢家的任何分块。
export async function d1Store(db: Database): Promise<Store> {
  const chunks = 'CREATE TABLE IF NOT EXISTS tenon_chunks (part INTEGER PRIMARY KEY, payload TEXT NOT NULL)'
  await db.batch([createState, seed, createLimits, chunks].map(sql => db.prepare(sql)))
  return {
    async load() {
      const [head, rows] = await db.batch([db.prepare(select), db.prepare('SELECT payload FROM tenon_chunks ORDER BY part')])
      const { version, body } = head.results[0] as Snapshot
      if (!body.startsWith('chunks:')) return { version, body }
      const text = rows.results.map(row => (row as { payload: string }).payload).join('')
      if (text.length !== Number(body.split(':')[1])) throw new Error('D1 状态不完整')
      return { version, body: text }
    },
    async save(version, body) {
      const marker = 'chunks:' + body.length + ':' + crypto.randomUUID()
      const guard = ' WHERE EXISTS (SELECT 1 FROM tenon_state WHERE id=1 AND body=?)'
      const batch = [db.prepare(cas).bind(marker, version), db.prepare('DELETE FROM tenon_chunks' + guard).bind(marker)]
      let start = 0
      while (start < body.length) {
        let end = Math.min(start + 350_000, body.length)
        // 不截断代理对，最坏情况下每个分块约 1.05 MB。
        if (end < body.length && /[\uD800-\uDBFF]/.test(body[end - 1])) end--
        batch.push(db.prepare('INSERT INTO tenon_chunks (part,payload) SELECT ?,?' + guard)
          .bind(batch.length - 2, body.slice(start, end), marker))
        start = end
      }
      return (await db.batch(batch))[0].meta.changes === 1
    },
    async count(key, until) {
      if (Math.random() < 0.03) await db.prepare(prune).bind(Date.now()).run()
      return (await db.prepare(limit).bind(key, until).first<{ hits: number }>())!.hits
    },
  }
}

export class HttpError extends Error {
  readonly status: number
  constructor(status: number, message: string) { super(message); this.status = status }
}

export async function transaction<S, R>(store: Store, init: () => S, mutate: (s: S) => R): Promise<R> {
  for (let i = 0; i < 12; i++) {
    const { version, body } = await store.load()
    const state: S = body ? JSON.parse(body) : init()
    const result = mutate(state)
    if (await store.save(version, JSON.stringify(state))) return result
    await new Promise(resolve => setTimeout(resolve, Math.random() * (i + 1) * 8))
  }
  throw new HttpError(503, '并发操作较多，请使用同一幂等键重试')
}
