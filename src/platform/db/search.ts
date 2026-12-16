import { sql, type SQL } from 'drizzle-orm'
import type { Filter } from '../../domain/queries.ts'
import { decode, type Repo } from './repo.ts'

export const roleFields = sql`id,name,scopes_json,revision,created_at,COALESCE(updated_at,created_at) AS updated_at,
  CAST((SELECT COUNT(*) FROM user_roles WHERE role_id=roles.id) AS INTEGER) AS member_count`

type Definition = readonly [string, SQL, readonly string[]]
export async function search(repo: Repo, name: string, filter: Filter, adminSession = false) {
  const { userId, status, query, roleId, limit = 25, offset = 0 } = filter
  const where: SQL[] = []
  const provider = repo.json('checkout_json', 'provider')
  const separator = repo.pg ? sql`strpos(email,'@')` : sql`instr(email,'@')`
  const mask = sql`CASE WHEN ${separator}>2 THEN substr(email,1,1) ELSE '' END || '***' ||
    CASE WHEN ${separator}>0 THEN substr(email,${separator}) ELSE '' END`
  const member = roleId ? sql`, EXISTS(SELECT 1 FROM user_roles WHERE user_id=users.id AND role_id=${roleId}) AS member` : sql``
  const orders: Definition = ['orders', sql`id,user_id,plan_id,amount,currency,status,created_at,paid_at,refunded_at,
    ${provider} AS payment_provider ${adminSession ? sql`,plan_name,credits` : sql``}`,
    ['id', 'user_id', 'plan_id', 'status', 'currency']]
  const timeline: Definition = ['timeline_events', sql`id,user_id,body,created_at`, ['id', 'body']]
  const definitions: Record<string, Definition> = {
    'admin.users': ['users', sql`id,name,${mask} AS masked_email,role,verified,created_at`, ['id', 'name']],
    'admin.accounts': ['users', sql`id,name,email,${mask} AS masked_email,role,verified,disabled_at,created_at ${member}`,
      ['id', 'name', 'email']],
    'admin.roles': ['roles', roleFields, ['id', 'name', 'scopes_json']],
    'admin.timeline': timeline,
    'admin.activity': timeline,
    'ticket.list': ['tickets', sql`id,user_id,subject,status,created_at`, ['id', 'user_id', 'subject']],
    'ai.tasks': ['tasks', sql`id,user_id,kind,status,cost,created_at,finished_at,provider`,
      ['id', 'user_id', 'kind', 'status', 'provider']],
    'billing.orders': orders, 'billing.payments': orders, 'billing.refunds': orders,
    'billing.plans': ['plans', sql`id,name,price,cny_price,credits,"interval",enabled`, ['id', 'name']],
    'post.list': ['posts', sql`id,slug,title,body,category,created_at,updated_at`, ['slug', 'title', 'body', 'category']],
    'submission.list': ['submissions', sql`id,user_id,order_id,title,body,url,status,created_at`,
      ['id', 'user_id', 'title', 'url', 'body']],
    'affiliate.withdrawals': ['withdrawals', sql`id,user_id,amount,account,status,created_at`, ['id', 'user_id', 'account']],
    'redeem.list': ['redeem_codes', sql`code,amount,limit_count AS "limit",used_count AS used,expires_at,plan_id,plan_name,member_days`,
      ['code', 'plan_id', 'plan_name']],
    'approval.list': ['approvals', sql`id,user_id,agent_id,operation,input_json,quote_json,status,created_at,decided_at,
      (SELECT name FROM agent_tokens WHERE id=approvals.agent_id) AS agent_name`, ['id', 'agent_id', 'operation']],
    'audit.list': ['audit_logs', sql`id,user_id,agent_id,operation,role_change_json,created_at`, ['id', 'operation', 'user_id', 'agent_id']],
    'delivery.list': ['outbox_deliveries', sql`id,operation,channel,status,attempts,next_at,last_error,created_at`,
      ['id', 'operation', 'channel']],
    'agent.list': ['agent_tokens', sql`id,user_id,name,scopes_json,created_at,expires_at,revoked_at`, ['id', 'user_id', 'name']],
  }
  const [table, fields, match] = definitions[name]
  const user = table === 'users'
  if (userId) where.push(sql`${sql.identifier(user ? 'id' : 'user_id')}=${userId}`)
  if (roleId) where.push(sql`role='user'`)
  if (status) {
    if (user) where.push(status === 'disabled' ? sql`disabled_at IS NOT NULL` :
      sql`verified=${repo.pg ? status === 'verified' : Number(status === 'verified')}`)
    else if (table === 'agent_tokens') where.push(status === 'revoked' ? sql`revoked_at IS NOT NULL` :
      sql`revoked_at IS NULL AND expires_at ${status === 'active' ? sql`>` : sql`<=`} ${Date.now()}`)
    else where.push(sql`status=${status}`)
  }
  if (name === 'billing.payments') where.push(sql`status IN ('paid','refunded')`)
  if (name === 'billing.refunds') where.push(sql`status='refunded'`)
  // 只有管理员网页会话附带账户信息。被委托操作与已有令牌仍使用原字段集。
  const withEmail = adminSession && ['tickets', 'submissions', 'withdrawals', 'agent_tokens', 'audit_logs'].includes(table)
  const withName = adminSession && ['tasks', 'orders', 'timeline_events'].includes(table)
  const owner = sql`users.id=${sql.identifier(table)}.user_id`
  const account = withEmail ? sql`,(SELECT email FROM users WHERE ${owner}) AS email` :
    withName ? sql`,(SELECT name FROM users WHERE ${owner}) AS user_name` : sql``
  if (query) {
    const pattern = '%' + query.toLowerCase().replace(/[!%_]/g, '!$&') + '%'
    const matches = match.map(k => sql`lower(${sql.identifier(k)}) LIKE ${pattern} ESCAPE '!'`)
    if (name === 'admin.users') matches.push(sql`lower(email)=${query.toLowerCase()}`)
    if (table === 'orders') matches.push(sql`lower(${provider}) LIKE ${pattern} ESCAPE '!'`)
    if (withEmail) matches.push(sql`EXISTS(SELECT 1 FROM users WHERE ${owner} AND lower(email) LIKE ${pattern} ESCAPE '!')`)
    if (table === 'tickets') matches.push(sql`EXISTS(SELECT 1 FROM ticket_messages WHERE ticket_id=tickets.id
      AND lower(body) LIKE ${pattern} ESCAPE '!')`)
    if (table === 'approvals') matches.push(sql`EXISTS(SELECT 1 FROM agent_tokens WHERE id=approvals.agent_id
      AND lower(name) LIKE ${pattern} ESCAPE '!')`)
    where.push(sql`(${sql.join(matches, sql` OR `)})`)
  }
  const from = sql`FROM ${sql.identifier(table)} ${where.length ? sql`WHERE ${sql.join(where, sql` AND `)}` : sql``}`
  const sort: Record<string, SQL> = {
    'billing.payments': sql`paid_at DESC, id DESC`, 'billing.refunds': sql`refunded_at DESC, id DESC`,
    'billing.plans': sql`sort_order, id`, 'redeem.list': sql`expires_at DESC, code DESC`,
    'post.list': sql`updated_at DESC, id DESC`,
  }
  const order = sort[name] ?? sql`${roleId ? sql`member DESC,` : sql``} created_at DESC, id DESC`
  const [count] = await repo.rows(sql`SELECT COUNT(*) AS n ${from}`)
  const rows = await repo.rows(sql`SELECT ${fields} ${account} ${from} ORDER BY ${order} LIMIT ${limit} OFFSET ${offset}`)
  const items = rows.map(decode)
  if (table === 'tickets' && items.length) {
    const messages = await repo.rows(sql`SELECT ticket_id,user_id,body,created_at FROM ticket_messages
      WHERE ticket_id IN (${sql.join(items.map(t => sql`${t.id}`), sql`, `)}) ORDER BY created_at,id`)
    for (const item of items) item.messages = messages.filter(m => m.ticket_id === item.id).map(({ ticket_id, ...m }) => decode(m))
  }
  return { total: Number(count.n), items }
}
