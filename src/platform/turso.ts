import { cas, createLimits, createState, limit, prune, seed, select, type Store } from './storage.ts'

type Value = { type: 'integer' | 'text'; value: string }
type Result = { rows: Value[][]; affected_row_count: number }
type Query = [string, ...(string | number)[]]
function integer(v: Value) {
  const n = Number(v.value)
  if (v.type !== 'integer' || !Number.isSafeInteger(n) || n < 0) throw new Error('libSQL 返回无效计数')
  return n
}

export async function tursoStore(connection: string, token?: string): Promise<Store> {
  const url = new URL(connection.replace(/^libsql:\/\//i, 'https://'))
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
  if ((url.protocol !== 'https:' && !(local && url.protocol === 'http:')) ||
      url.username || url.password || url.search || url.hash || url.pathname !== '/')
    throw new Error('libSQL 连接串应为不含凭据、路径或参数的安全地址')
  if (!local && !token) throw new Error('需要设置 TURSO_AUTH_TOKEN')
  const headers = new Headers({ 'content-type': 'application/json' })
  if (token) headers.set('authorization', 'Bearer ' + token)

  // Hrana HTTP，每次只提交原子语句。失败不自动重发，防止丢失响应后重复计数。
  async function pipeline(...statements: Query[]) {
    const requests = statements.map(([sql, ...args]) => ({
      type: 'execute',
      stmt: { sql, args: args.map(v => ({ type: typeof v === 'number' ? 'integer' : 'text', value: String(v) })) },
    }))
    const response = await fetch(new URL('/v3/pipeline', url), {
      headers, method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
      body: JSON.stringify({ requests: [...requests, { type: 'close' }] }),
    })
    if (!response.ok) throw new Error('libSQL HTTP ' + response.status)
    const { results } = await response.json() as { results: { type: string; response?: { result: Result } }[] }
    if (results.length !== statements.length + 1 || results.some(item => item.type !== 'ok'))
      throw new Error('libSQL 执行失败')
    return results[statements.length - 1].response!.result
  }
  await pipeline([createState], [seed], [createLimits])
  return {
    async load() {
      const [[version, body]] = (await pipeline([select])).rows
      if (body.type !== 'text') throw new Error('libSQL 状态无效')
      return { version: integer(version), body: body.value }
    },
    async save(version, body) {
      return (await pipeline([cas, body, version])).affected_row_count === 1
    },
    async count(key, until) {
      const cleanup: Query[] = Math.random() < 0.03 ? [[prune, Date.now()]] : []
      return integer((await pipeline(...cleanup, [limit, key, until])).rows[0][0])
    },
  }
}
