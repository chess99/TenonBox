import { sql, type SQL } from 'drizzle-orm'
import type { Filter } from '../../domain/queries.ts'
import { decode, type Repo } from './repo.ts'

export async function search(repo: Repo, name: string, filter: Filter) {
  const { userId, status, query, limit = 25, offset = 0 } = filter
  const where: SQL[] = []
  const provider = repo.json('checkout_json', 'provider')
  const user = name === 'admin.users'
  const separator = repo.pg ? sql`strpos(email,'@')` : sql`instr(email,'@')`
  const mask = sql`CASE WHEN ${separator}>2 THEN substr(email,1,1) ELSE '' END || '***' ||
    CASE WHEN ${separator}>0 THEN substr(email,${separator}) ELSE '' END`
  const definitions = {
    'admin.users': ['users', sql`id,name,${mask} AS masked_email,role,verified,created_at`, ['id', 'name']],
    'admin.timeline': ['timeline_events', sql`id,user_id,body,created_at`, ['id', 'body']],
    'ticket.list': ['tickets', sql`id,user_id,subject,status,created_at`, ['id', 'user_id', 'subject']],
    'ai.tasks': ['tasks', sql`id,user_id,kind,status,cost,created_at,finished_at,provider`,
      ['id', 'user_id', 'kind', 'status', 'provider']],
  } as const
  const [table, fields, match]: readonly [string, SQL, readonly string[]] = definitions[name as keyof typeof definitions] ??
    ['orders', sql`id,user_id,plan_id,amount,currency,status,created_at,paid_at,refunded_at,${provider} AS payment_provider`,
      ['id', 'user_id', 'plan_id', 'status', 'currency']]
  if (userId) where.push(sql`${sql.identifier(user ? 'id' : 'user_id')}=${userId}`)
  if (status) where.push(user ? sql`verified=${repo.pg ? status === 'verified' : Number(status === 'verified')}` : sql`status=${status}`)
  if (name === 'billing.payments') where.push(sql`status IN ('paid','refunded')`)
  if (name === 'billing.refunds') where.push(sql`status='refunded'`)
  if (query) {
    const pattern = '%' + query.toLowerCase().replace(/[!%_]/g, '!$&') + '%'
    const matches = match.map(k => sql`lower(${sql.identifier(k)}) LIKE ${pattern} ESCAPE '!'`)
    if (user) matches.push(sql`lower(email)=${query.toLowerCase()}`)
    if (table === 'orders') matches.push(sql`lower(${provider}) LIKE ${pattern} ESCAPE '!'`)
    where.push(sql`(${sql.join(matches, sql` OR `)})`)
  }
  const from = sql`FROM ${sql.identifier(table)} ${where.length ? sql`WHERE ${sql.join(where, sql` AND `)}` : sql``}`
  const date = name === 'billing.payments' ? 'paid_at' : name === 'billing.refunds' ? 'refunded_at' : 'created_at'
  const [count] = await repo.rows(sql`SELECT COUNT(*) AS n ${from}`)
  const rows = await repo.rows(sql`SELECT ${fields} ${from} ORDER BY ${sql.identifier(date)} DESC, id DESC
    LIMIT ${limit} OFFSET ${offset}`)
  const items = rows.map(decode)
  if (table === 'tickets' && items.length) {
    const messages = await repo.rows(sql`SELECT ticket_id,user_id,body,created_at FROM ticket_messages
      WHERE ticket_id IN (${sql.join(items.map(t => sql`${t.id}`), sql`, `)}) ORDER BY created_at,id`)
    for (const item of items) item.messages = messages.filter(m => m.ticket_id === item.id).map(({ ticket_id, ...m }) => decode(m))
  }
  return { total: Number(count.n), items }
}
