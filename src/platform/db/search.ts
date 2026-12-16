import { sql, type SQL } from 'drizzle-orm'
import { publicOrder } from '../../domain/view.ts'
import { render } from '../../domain/render.ts'
import { check, historySize, type ConversationSummary, type DomainState, type Order, type Task } from '../../domain/model.ts'
import type { Filter, HistoryKey } from '../../domain/queries.ts'
import type { Row } from './runtime.ts'
import { decode, type Repo } from './repo.ts'

export const roleFields = sql`id,name,scopes_json,revision,created_at,COALESCE(updated_at,created_at) AS updated_at,
  CAST((SELECT COUNT(*) FROM user_roles WHERE role_id=roles.id) AS INTEGER) AS member_count`

const postFields = sql`id,slug,title,category,created_at,updated_at`
const summary = sql`${postFields},substr(body,1,350) AS excerpt`
function summarize(row: Row): Row {
  const text = String(row.excerpt).replace(/!?\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[#*_`>]/g, '').replace(/\s+/g, ' ').trim()
  const chars = Array.from(text)
  return { ...decode(row), excerpt: chars.slice(0, 135).join('') + (chars.length > 135 ? '…' : '') }
}

export async function article(repo: Repo, slug: string) {
  const [post] = await repo.rows(sql`SELECT ${postFields},body FROM posts WHERE slug=${slug}`)
  if (!post) return
  const same = post.category == null ? sql`category IS NULL` : sql`category=${post.category}`
  const related = await repo.rows(sql`SELECT ${summary} FROM posts WHERE ${same} AND id<>${post.id}
    ORDER BY updated_at DESC,id DESC LIMIT 3`)
  return { ...decode(post), related: related.map(summarize) }
}

// 先分页会话，再按首轮时间和编号取标题。相同毫秒的轮次也有确定的顺序。
export async function conversationPage(repo: Repo, workspace: string, user: string, filter: Filter) {
  const { id, limit = historySize, offset = 0 } = filter
  const mine = sql`workspace_id=${workspace} AND user_id=${user}`
  if (id) {
    const from = sql`FROM tasks WHERE ${mine} AND conversation_id=${id}`
    const [row] = await repo.rows(sql`SELECT prompt AS title, (SELECT COUNT(*) ${from}) AS n
      ${from} ORDER BY created_at, id LIMIT 1`)
    check(row, '对话不存在', 404)
    const turns = await repo.list<Task>('tasks', sql`WHERE ${mine} AND conversation_id=${id}
      ORDER BY created_at DESC,id DESC LIMIT ${limit} OFFSET ${offset}`, taskFields)
    return { id, title: row.title, total: Number(row.n), turns: turns.reverse().map(render) }
  }
  const source = sql`FROM tasks WHERE ${mine} AND conversation_id IS NOT NULL`
  const [count] = await repo.rows(sql`SELECT COUNT(DISTINCT conversation_id) AS n ${source}`)
  return { total: Number(count.n), items: await conversationRows(repo, workspace, user, limit, offset) }
}

export async function conversationRows(repo: Repo, workspace: string, user: string, limit: number, offset = 0) {
  const mine = sql`workspace_id=${workspace} AND user_id=${user}`
  const source = sql`FROM tasks WHERE ${mine} AND conversation_id IS NOT NULL`
  const rows = await repo.rows(sql`SELECT c.*, (SELECT prompt FROM tasks WHERE ${mine}
      AND conversation_id=c.id AND created_at=c.created_at ORDER BY id LIMIT 1) AS title
    FROM (SELECT conversation_id AS id, COUNT(*) AS turn_count, MIN(created_at) AS created_at,
      MAX(created_at) AS updated_at ${source} GROUP BY conversation_id
      ORDER BY updated_at DESC, conversation_id DESC LIMIT ${limit} OFFSET ${offset}) c
    ORDER BY c.updated_at DESC, c.id DESC`)
  return rows.map((row): ConversationSummary => ({
    id: String(row.id), title: String(row.title), turnCount: Number(row.turn_count),
    createdAt: Number(row.created_at), updatedAt: Number(row.updated_at),
  }))
}

type Definition = readonly [string, SQL, readonly string[]]
export async function search(repo: Repo, name: string, filter: Filter, adminSession = false, workspace?: string) {
  const { userId, status, query, roleId, limit = 25, offset = 0 } = filter
  const where: SQL[] = []
  if (workspace) where.push(sql`workspace_id=${workspace}`)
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
    'post.list': ['posts', summary, ['slug', 'title', 'body', 'category']],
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
  if (name === 'post.list' && filter.category) where.push(sql`category=${filter.category}`)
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
  const total = Number(count.n)
  if (name === 'post.list') {
    const categories = await repo.rows(sql`SELECT DISTINCT category FROM posts WHERE category IS NOT NULL AND category<>'' ORDER BY category`)
    return { total, items: rows.map(summarize), categories: categories.map(r => String(r.category)) }
  }
  const items = rows.map(decode)
  if (table === 'tickets') await ticketMessages(repo, items)
  return { total, items }
}

async function ticketMessages(repo: Repo, items: Row[], preview = false) {
  if (!items.length) return
  const tickets = new Map(items.map(t => [t.id, t]))
  for (const item of items) item.messages = []
  const ids = sql.join(items.map(t => sql`${t.id}`), sql`, `)
  const messages = await repo.rows(preview ? sql`SELECT * FROM (
    SELECT ticket_id,user_id,body,created_at,ROW_NUMBER() OVER (PARTITION BY ticket_id ORDER BY created_at DESC,id DESC) AS pos
    FROM ticket_messages WHERE ticket_id IN (${ids})
  ) AS recent WHERE pos<=4 ORDER BY pos DESC` : sql`SELECT ticket_id,user_id,body,created_at FROM ticket_messages
    WHERE ticket_id IN (${ids}) ORDER BY created_at,id`)
  for (const { ticket_id, pos, ...message } of messages) {
    const ticket = tickets.get(ticket_id)!
    if (Number(pos) === 4) ticket.hasEarlier = true
    else (ticket.messages as Row[]).push(decode(message))
  }
}

type History = Pick<DomainState, Exclude<HistoryKey, 'notifications'>> & { notifications: DomainState['outbox'] }
const tables = {
  orders: 'orders', ledger: 'credit_ledger', tasks: 'tasks', tickets: 'tickets', notifications: 'inbox_messages',
  timeline: 'timeline_events', withdrawals: 'withdrawals', submissions: 'submissions',
}
export const taskFields = sql`id,user_id,kind,status,cost,prompt,style,output,error,provider,conversation_id,created_at,finished_at`

// 首屏和后续页使用相同的归属条件和稳定排序。未落账的到期流水也参与计数和分页。
export function historySource(key: HistoryKey, workspace: string, now: number) {
  const mine = sql`WHERE workspace_id=${workspace}`
  if (key === 'ledger') return sql`FROM (
    SELECT id,user_id,type,amount,reason,source_id,created_at FROM credit_ledger ${mine}
    UNION ALL
    SELECT id,user_id,'expire',-remaining,'积分到期',id,expires_at FROM credit_batches ${mine}
      AND remaining>0 AND expires_at<=${now}
  ) AS entries`
  return sql`FROM ${sql.identifier(tables[key])} ${mine} ${key === 'tasks' ? sql`AND conversation_id IS NULL` : sql``}`
}

export async function historyRows<K extends HistoryKey>(repo: Repo, key: K, source: SQL, limit: number, offset = 0, preview = false) {
  const fields = key === 'tasks' ? taskFields : sql`*`
  const rows = await repo.rows(sql`SELECT ${fields} ${source} ORDER BY created_at DESC,id DESC LIMIT ${limit} OFFSET ${offset}`)
  const items = rows.map(decode)
  if (key === 'tickets') await ticketMessages(repo, items, preview)
  return items as History[K]
}

export async function historyPage(repo: Repo, key: HistoryKey, workspace: string, now: number, filter: Filter) {
  const source = historySource(key, workspace, now)
  const [count] = await repo.rows(sql`SELECT COUNT(*) AS n ${source}`)
  const rows = await historyRows(repo, key, source, filter.limit ?? historySize, filter.offset)
  const items = key === 'orders' ? (rows as Order[]).map(publicOrder) : key === 'tasks' ? (rows as Task[]).map(render) : rows
  return { total: Number(count.n), items }
}
