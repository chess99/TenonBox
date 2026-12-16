import { sql, type SQL } from 'drizzle-orm'
import type { Target } from '../../providers/types.ts'
import type { DomainState, Task, User } from '../../domain/model.ts'
import { expire, settle } from '../../domain/credits.ts'
import { catalog } from '../../domain/catalog.ts'
import { check, day, emptyRecords, type Input, type SelectedRecords } from '../model.ts'
import type { RelationalDb } from './runtime.ts'
import { roleFields } from './search.ts'
import { access, Changes, columns, insert, Repo } from './repo.ts'

type Group = SelectedRecords['roles'][number]
type Account = User & { passwordHash?: string; disabledAt?: number }
type Identity = { session?: string; bearer?: string }
type Load = (q: Selection) => Promise<unknown>
const newest = sql`ORDER BY created_at DESC, id DESC`
const text = (v: unknown) => typeof v === 'string' ? v.trim() : ''
const unique = <T extends { id: string }>(rows: T[]) => [...new Map(rows.map(r => [r.id, r])).values()]
const overdue = (now: number) => sql`status='pending' AND COALESCE(dispatched_at, created_at) <
  CAST(${now} AS BIGINT) - CASE WHEN dispatched_at IS NULL OR prediction_id IS NOT NULL THEN 3600000 ELSE 300000 END`
const personal = (id: string) => sql`SELECT w.id FROM workspaces w JOIN workspace_members m ON m.workspace_id=w.id
  WHERE w.kind='personal' AND w.owner_user_id=${id} AND m.user_id=w.owner_user_id AND m.role='owner'`

// 一次操作的记录集。未选中的行不会进入变更集，附属记录由所属实体的主键限定。
export class Selection {
  s = emptyRecords()
  repo: Repo
  db: RelationalDb
  now = Date.now()
  spaces = new Map<string, string>()
  constructor(repo: Repo, db: RelationalDb) { this.repo = repo; this.db = db }

  async space(id: string) {
    if (!this.spaces.has(id)) {
      const rows = await this.repo.rows(personal(id))
      check(rows.length === 1, '个人工作区不存在或归属异常', 409)
      this.spaces.set(id, String(rows[0].id))
    }
    return this.spaces.get(id)!
  }

  async users(tail: SQL, password = false) {
    const fields = sql`id, email, name, verified, role, created_at, disabled_at${password ? sql`, password_hash` : sql``}`
    const rows = await this.repo.list<Account>('users', tail, fields)
    const seen = new Set(this.s.users.map(u => u.id))
    for (const { passwordHash, disabledAt, ...user } of rows) {
      if (passwordHash) this.s.passwords[user.id] = passwordHash
      if (disabledAt) this.s.disabled[user.id] = disabledAt
      if (!seen.has(user.id)) this.s.users.push(user)
    }
    return rows
  }

  async roles(condition: SQL, memberId?: string) {
    const roles = await this.repo.list<Group>('roles', sql`WHERE ${condition} ${newest}`)
    if (!roles.length) return
    const members = memberId ? roles.map(role => ({ userId: memberId, roleId: role.id })) : await this.repo.list<{ userId: string; roleId: string }>('userRoles',
      sql`WHERE role_id IN (SELECT id FROM roles WHERE ${condition})`)
    const groups = new Map(roles.map(role => [role.id, role]))
    for (const role of roles) {
      role.updatedAt ??= role.createdAt
      role.memberIds = []
    }
    for (const { roleId, userId } of members) groups.get(roleId)?.memberIds.push(userId)
    this.s.roles = unique([...this.s.roles, ...roles])
  }

  async identity({ bearer, session }: Identity, password = false) {
    const s = this.s
    if (bearer) s.agents = await this.repo.list('agentTokens', sql`WHERE digest=${bearer}`)
    else if (session) s.sessions = await this.repo.list('sessions', sql`WHERE digest=${session} AND expires_at>${this.now}`)
    const id = s.agents[0]?.userId ?? s.sessions[0]?.userId
    if (id) {
      await this.users(sql`WHERE id=${id}`, password)
      if (s.users[0]?.role === 'user') await this.roles(sql`id IN (SELECT role_id FROM user_roles WHERE user_id=${id})`, id)
    }
    return id
  }

  async credentials(id?: string) {
    const rows = await this.repo.list<{ id: string; iv: string; box: string }>('credentials', id ? sql`WHERE id=${id}` : sql``)
    if (rows.length) this.s.credentials = Object.fromEntries(rows.map(({ id, iv, box }) => [id, { iv, box }]))
  }

  async receipt(key: string) {
    this.s.receipts = await this.repo.list('idempotencyReceipts', sql`WHERE key=${key}`)
    if (this.s.receipts[0]?.expiresAt <= this.now) {
      this.s.receipts = []
      this.repo.writes.push({ query: sql`DELETE FROM idempotency_receipts WHERE key=${key} AND expires_at<=${this.now}`, expected: 1 })
    }
    return this.s.receipts.length > 0
  }

  async config(key: 'settings' | 'policy') {
    const [row] = await this.repo.rows(sql`SELECT value_json FROM app_config WHERE key=${key}`)
    if (row) this.s.domain[key] = JSON.parse(String(row.value_json))
  }

  async account(email: string, signup = false, login = false, ref?: unknown) {
    const [user] = await this.users(sql`WHERE email=${email}`, true)
    if (login && user) this.s.sessions = await this.repo.list('sessions',
      sql`WHERE user_id=${user.id} ORDER BY created_at DESC, digest DESC`)
    if (signup && !user) {
      await this.owner()
      await this.config('settings')
      if (text(ref)) this.s.domain.referrals = await this.repo.list('referrals', sql`WHERE code=${text(ref).toUpperCase()}`)
    }
  }
  async owner() {
    this.s.ownerId = (await this.repo.rows(sql`SELECT id FROM users ORDER BY created_at, id LIMIT 1`))[0]?.id as string | undefined
  }
  async security(id: string, roles = false) {
    this.s.sessions = [...this.s.sessions.filter(v => v.userId !== id),
      ...await this.repo.list<SelectedRecords['sessions'][number]>('sessions', sql`WHERE user_id=${id}`)]
    this.s.codes = await this.repo.list('verificationCodes', sql`WHERE user_id=${id}`)
    this.s.agents = await this.repo.list('agentTokens', sql`WHERE user_id=${id} AND revoked_at IS NULL`)
    if (roles) await this.roles(sql`id IN (SELECT role_id FROM user_roles WHERE user_id=${id})`)
  }

  async roleChange(name: string, input: Input) {
    const roleId = text(input.id)
    const target = text(input.userId)
    const affected = name === 'role.assign' ? sql`SELECT id FROM users WHERE id=${target}` :
      sql`SELECT user_id FROM user_roles WHERE role_id=${roleId}`
    await this.roles(sql`id=${roleId} OR lower(name)=${text(input.name).toLowerCase()} OR
      id IN (SELECT role_id FROM user_roles WHERE user_id IN (${affected}))`)
    if (target) await this.users(sql`WHERE id=${target}`)
    this.s.agents = await this.repo.list('agentTokens', sql`WHERE user_id IN (${affected})`)
    this.s.approvals = await this.repo.list('approvals', sql`WHERE status='pending' AND
      agent_id IN (SELECT id FROM agent_tokens WHERE user_id IN (${affected}))`)
  }

  async taskRows(where: SQL, holds: boolean) {
    const rows = await this.repo.list<Task>('tasks', sql`WHERE ${where} ${newest}`)
    const links = holds && rows.length ? await this.repo.list<Task['holds'][number] & { taskId: string }>(
      'taskHolds', sql`WHERE task_id IN (SELECT id FROM tasks WHERE ${where})`) : []
    const tasks = new Map(rows.map(t => [t.id, t]))
    for (const task of rows) task.holds = []
    for (const { taskId, ...hold } of links) tasks.get(taskId)?.holds.push(hold)
    this.s.domain.tasks = rows
  }

  async wallet(id: string, options: { task?: string; chat?: string; order?: string } = {}) {
    const w = await this.space(id)
    const d = this.s.domain
    const conditions = this.db.mode === 'production' ? [overdue(this.now)] : []
    if (options.task) conditions.push(sql`id=${options.task} OR id IN (SELECT id FROM tasks WHERE workspace_id=${w}
      AND status='succeeded' AND conversation_id IN (SELECT conversation_id FROM tasks WHERE id=${options.task}
        AND workspace_id=${w}) ${newest} LIMIT 12)`)
    if (options.chat) conditions.push(sql`conversation_id=${options.chat}`)
    if (options.order) conditions.push(sql`status='pending' AND id IN (SELECT task_id FROM task_holds
      WHERE batch_id IN (SELECT id FROM credit_batches WHERE order_id=${options.order}))`)
    const where = sql`workspace_id=${w} AND (${sql.join(conditions, sql` OR `)})`
    if (conditions.length) await this.taskRows(where, true)
    const held = d.tasks.length ? sql`OR id IN (SELECT batch_id FROM task_holds WHERE task_id IN
      (SELECT id FROM tasks WHERE ${where} AND status='pending'))` : sql``
    const order = options.order ? sql`OR order_id=${options.order}` : sql``
    d.batches = await this.repo.list('creditBatches', sql`WHERE workspace_id=${w} AND (remaining>0 ${held} ${order})
      ORDER BY expires_at ASC NULLS LAST, created_at ASC, id ASC`)
    const [sum] = await this.repo.rows(sql`SELECT COALESCE(SUM(amount),0) AS balance FROM credit_ledger WHERE workspace_id=${w}`)
    d.openingBalance = Number(sum.balance)
  }

  async commissions(id: string) {
    const w = await this.space(id)
    const d = this.s.domain
    const orders = await this.repo.list<DomainState['orders'][number]>('orders',
      sql`WHERE status='paid' AND ${this.repo.json('commission_json', 'userId')}=${id}`)
    d.orders = unique([...d.orders, ...orders])
    d.withdrawals = await this.repo.list('withdrawals', sql`WHERE workspace_id=${w} AND status IN ('pending','paid') ${newest}`)
    await this.config('policy')
  }

  async settlement(condition: SQL, invoice?: { invoiceId?: string; stripeId?: string }) {
    const d = this.s.domain
    // PostgreSQL 先锁定收款行，避免并发入账先插入批次再升级订单外键锁。
    d.orders = await this.repo.list('orders', sql`WHERE ${condition} ${this.repo.pg ? sql`FOR UPDATE` : sql``}`)
    const row = d.orders[0]
    if (!row) return
    const id = row.userId, w = await this.space(id)
    if (row.credits) await this.wallet(id, row.status === 'paid' && !invoice?.invoiceId ? { order: row.id } : {})
    if (row.interval !== 'once') {
      d.subscriptions = await this.repo.list('subscriptions', sql`WHERE workspace_id=${w} AND
        (id=${row.subscriptionId ?? null} OR stripe_id=${invoice?.stripeId ?? null} OR id IN
          (SELECT id FROM subscriptions WHERE workspace_id=${w} ${newest} LIMIT 1)) ${newest}`)
      if (row.subscriptionId || invoice?.invoiceId) {
        const others = await this.repo.list<DomainState['orders'][number]>('orders',
          sql`WHERE workspace_id=${w} AND (subscription_id=${row.subscriptionId ?? null} OR invoice_id=${invoice?.invoiceId ?? null})`)
        d.orders = unique([...d.orders, ...others])
      }
    }
    if (row.planId === 'submission') d.submissions = await this.repo.list('submissions', sql`WHERE order_id=${row.id}`)
    if (row.status === 'pending' || invoice?.invoiceId) {
      d.referrals = await this.repo.list('referrals', sql`WHERE user_id=${id}`)
      if (d.referrals[0]?.invitedBy) {
        await this.config('policy')
        const [count] = await this.repo.rows(sql`SELECT COUNT(*) AS n FROM orders WHERE workspace_id=${w}
          AND currency='USD' AND paid_at IS NOT NULL`)
        d.paidCount = Number(count.n)
      }
    } else if (row.commission) await this.commissions(row.commission.userId)
  }

  async provider(id: string | undefined, target: Target) {
    const d = this.s.domain
    if ('taskId' in target) return this.wallet(id!, { task: text(target.taskId) })
    if ('orderId' in target) {
      if (target.settlement) return this.settlement(sql`id=${text(target.orderId)}`, target)
      d.orders = await this.repo.list('orders', sql`WHERE id=${text(target.orderId)} AND user_id=${id}`)
    } else if ('reference' in target) await this.settlement(sql`reference=${target.reference}`)
    else if ('checkoutKey' in target) await this.settlement(sql`${this.repo.json('checkout_json', 'key')}=${target.checkoutKey}`)
    else if ('sessionId' in target) d.orders = await this.repo.list('orders',
      sql`WHERE ${this.repo.json('checkout_json', 'sessionId')}=${target.sessionId}`)
    else if ('stripeId' in target) d.subscriptions = await this.repo.list('subscriptions', sql`WHERE stripe_id=${target.stripeId}`)
    else d.subscriptions = await this.repo.list('subscriptions', sql`WHERE user_id=${id} ${newest} LIMIT 1`)
  }

  async action(id: string, name: string, input: Input) {
    const s = this.s, d = s.domain, repo = this.repo
    const item = text(input.id), user = text(input.userId)
    if (name.startsWith('role.')) return this.roleChange(name, input)
    if (['ai.create', 'ai.finish', 'ai.chat', 'ai.deleteChat'].includes(name)) return this.wallet(id, { task: text(input.taskId), chat: item })
    if (name === 'billing.plan' || name === 'billing.gift' || (name === 'redeem.create' && input.planId))
      d.catalog = await repo.list('plans', sql`WHERE id=${name === 'billing.plan' ? item : text(input.planId)}`)
    switch (name) {
      case 'workspace.read': return this.view(id, false)
      case 'admin.read': return this.view(undefined, true)
      case 'account.password': return this.security(id)
      case 'user.update':
        await this.users(sql`WHERE id=${item}`)
        await this.owner()
        return this.security(item, true)
      case 'agent.revoke': s.agents = await repo.list('agentTokens', sql`WHERE id=${item}`); break
      case 'delivery.retry': s.deliveries = await repo.list('outboxDeliveries', sql`WHERE id=${item}`); break
      case 'approval.decide': {
        s.approvals = await repo.list('approvals', sql`WHERE id=${item}`)
        const approval = s.approvals[0]
        if (approval?.status !== 'pending' || input.approve !== true) break
        s.agents = await repo.list('agentTokens', sql`WHERE id=${approval.agentId}`)
        const owner = s.agents[0]?.userId
        if (!owner) break
        await this.users(sql`WHERE id=${owner}`)
        await this.roles(sql`id IN (SELECT role_id FROM user_roles WHERE user_id=${owner})`)
        await this.action(owner, approval.operation, approval.input)
        break
      }
      case 'billing.settings': case 'submission.create': return this.config('settings')
      case 'affiliate.configure': return this.config('policy')
      case 'affiliate.withdraw': return this.commissions(id)
      case 'affiliate.decide':
        d.withdrawals = await repo.list('withdrawals', sql`WHERE id=${item}`)
        if (d.withdrawals[0]?.status === 'pending' && input.approve) await this.commissions(d.withdrawals[0].userId)
        break
      case 'billing.checkout': case 'billing.renew': case 'billing.cancel': {
        const w = await this.space(id)
        d.subscriptions = await repo.list('subscriptions', sql`WHERE workspace_id=${w} ${newest} LIMIT 1`)
        if (name === 'billing.cancel') break
        const planId = name === 'billing.renew' ? d.subscriptions[0]?.planId : text(input.planId)
        d.catalog = await repo.list('plans', sql`WHERE id=${planId ?? ''}`)
        if (d.catalog[0]?.interval !== 'once') d.orders = await repo.list('orders', sql`WHERE workspace_id=${w}
          AND "interval"<>'once' AND (status='pending' OR (status='paid' AND period_start>${this.now}))`)
        break
      }
      case 'billing.pay': return this.settlement(sql`id=${text(input.orderId)} AND user_id=${id}`)
      case 'billing.refund': return this.settlement(sql`id=${text(input.orderId)}`)
      case 'submission.review':
        d.submissions = await repo.list('submissions', sql`WHERE id=${item}`)
        if (d.submissions[0] && input.approve === false) await this.settlement(sql`id=${d.submissions[0].orderId}`)
        break
      case 'credits.grant': case 'billing.gift':
        if (!(await this.users(sql`WHERE id=${user}`)).length) break
        if (name === 'billing.gift') d.memberships = await repo.list('memberships', sql`WHERE user_id=${user} ${newest} LIMIT 1`)
        return this.wallet(user)
      case 'credits.redeem': {
        const code = text(input.code).toUpperCase()
        await this.codes(sql`WHERE code=${code}`)
        if (!d.codes.length) break
        if ((await repo.rows(sql`SELECT 1 FROM redeem_claims WHERE code=${code} AND user_id=${id}`)).length)
          d.codes[0].usedBy.push(id)
        if (d.codes[0].planId) d.memberships = await repo.list('memberships', sql`WHERE user_id=${id} ${newest} LIMIT 1`)
        return this.wallet(id)
      }
      case 'post.publish': case 'post.remove':
        d.posts = await repo.list('posts', sql`WHERE id=${item} OR slug=${text(input.slug).toLowerCase()}`)
        break
      case 'ticket.respond': case 'ticket.resolve': case 'ticket.reply': case 'ticket.close':
        d.tickets = await repo.list('tickets', sql`WHERE id=${item}`)
        for (const ticket of d.tickets) ticket.messages = []
        break
      case 'notification.read':
        d.outbox = await repo.list('inboxMessages', sql`WHERE user_id=${id} AND NOT "read"`)
        break
    }
  }

  async codes(tail: SQL) {
    const rows = await this.repo.list<DomainState['codes'][number] & { limitCount: number }>('redeemCodes', tail)
    this.s.domain.codes = rows.map(({ limitCount, ...row }) => ({ ...row, limit: limitCount, usedBy: [] }))
  }

  async overview(offset: number) {
    const repo = this.repo
    const start = (Math.floor((this.now - offset) / day) - 6) * day + offset
    const [counts] = await repo.rows(sql`SELECT
      (SELECT COUNT(*) FROM users) AS registered,
      (SELECT COUNT(DISTINCT user_id) FROM tasks WHERE status='succeeded') AS generated,
      (SELECT COUNT(DISTINCT user_id) FROM orders) AS checkout,
      (SELECT COUNT(DISTINCT user_id) FROM orders WHERE paid_at IS NOT NULL) AS paid,
      (SELECT COUNT(*) FROM tickets WHERE status='open') AS tickets,
      (SELECT COUNT(*) FROM approvals WHERE status='pending') AS approvals,
      (SELECT COUNT(*) FROM submissions WHERE status='pending') AS submissions,
      (SELECT COUNT(*) FROM withdrawals WHERE status='pending') AS withdrawals,
      (SELECT COUNT(*) FROM outbox_deliveries WHERE status='failed') AS deliveries`)
    const days = Array.from({ length: 7 }, (_, i) => {
      const date = new Date(start + i * day - offset)
      return { date: (date.getUTCMonth() + 1) + '/' + date.getUTCDate(), accounts: 0, orders: 0 }
    })
    for (const key of ['accounts', 'orders'] as const) {
      const table = sql.identifier(key === 'accounts' ? 'users' : 'orders')
      const rows = await repo.rows(sql`SELECT (created_at - CAST(${start} AS BIGINT)) / 86400000 AS bucket,
        COUNT(*) AS n FROM ${table} WHERE created_at>=${start} AND created_at<${start + 7 * day} GROUP BY 1`)
      for (const row of rows) days[Number(row.bucket)][key] = Number(row.n)
    }
    this.s.domain.summary = {
      funnel: { registered: Number(counts.registered), generated: Number(counts.generated),
        checkout: Number(counts.checkout), paid: Number(counts.paid) },
      overview: { days, tickets: Number(counts.tickets), approvals: Number(counts.approvals),
        submissions: Number(counts.submissions), withdrawals: Number(counts.withdrawals), deliveries: Number(counts.deliveries) },
    }
  }

  async totals(id: string, workspace: string) {
    const repo = this.repo, d = this.s.domain
    const mine = sql`WHERE workspace_id=${workspace}`
    const [wallet] = await repo.rows(sql`SELECT
      (SELECT COALESCE(SUM(amount),0) FROM credit_ledger ${mine}) -
      (SELECT COALESCE(SUM(remaining),0) FROM credit_batches ${mine} AND expires_at<=${this.now}) AS balance,
      (SELECT COALESCE(SUM(cost),0) FROM tasks ${mine} AND status='pending') AS reserved`)
    d.walletTotals = { balance: Number(wallet.balance), reserved: Number(wallet.reserved) }
    const [account] = await repo.rows(sql`SELECT
      (SELECT COUNT(*) FROM referrals WHERE invited_by=${id}) AS invited,
      (SELECT COALESCE(SUM(amount),0) FROM withdrawals ${mine} AND status='pending') AS pending,
      (SELECT COALESCE(SUM(amount),0) FROM withdrawals ${mine} AND status='paid') AS paid,
      COALESCE(SUM(CASE WHEN unlock_at>${this.now} THEN amount ELSE 0 END),0) AS frozen,
      COALESCE(SUM(CASE WHEN unlock_at>${this.now} THEN 0 ELSE amount END),0) AS earned
      FROM (SELECT CAST(${repo.json('commission_json', 'amount')} AS BIGINT) AS amount,
        CAST(${repo.json('commission_json', 'availableAt')} AS BIGINT) AS unlock_at
        FROM orders WHERE status='paid' AND ${repo.json('commission_json', 'userId')}=${id}) AS commissions`)
    d.affiliateTotals = { invited: Number(account.invited), pending: Number(account.pending), paid: Number(account.paid),
      earned: Number(account.earned), frozen: Number(account.frozen) }
  }

  async view(id: string | undefined, admin: boolean, platform = false, offset = 0, slug = '') {
    const s = this.s, d = s.domain, repo = this.repo
    d.catalog = await repo.list('plans', sql`ORDER BY sort_order, id`,
      sql`id,name,price,cny_price,credits,"interval",enabled`)
    if (!d.catalog.length) delete d.catalog
    if (admin) {
      await this.overview(offset)
      if (platform) s.roleSummary = await repo.list('roles', newest, roleFields)
      if (!id) return
    }
    await this.config('settings')
    await this.config('policy')
    d.posts = await repo.list('posts', sql`ORDER BY CASE WHEN slug=${slug} THEN 0 ELSE 1 END, updated_at DESC, id DESC LIMIT 50`)
    d.submissions = await repo.list('submissions', sql`WHERE status='approved' ${newest} LIMIT 50`)
    if (!id) return
    const w = await this.space(id)
    const mine = sql`WHERE workspace_id=${w}`
    const recent = sql`${mine} ${newest} LIMIT 100`
    await this.totals(id, w)
    // 到期但尚未落账的批次和真实流水合并排序后再取最近 100 条。
    d.ledger = await repo.list('creditLedger', recent)
    d.batches = await repo.list('creditBatches', sql`${mine} AND remaining>0 AND expires_at<=${this.now}
      ORDER BY expires_at DESC,id DESC LIMIT 100`)
    d.subscriptions = await repo.list('subscriptions', sql`${mine} ${newest} LIMIT 1`)
    d.memberships = await repo.list('memberships', sql`${mine} ${newest} LIMIT 1`)
    d.outbox = await repo.list('inboxMessages', recent)
    d.referrals = await repo.list('referrals', sql`WHERE user_id=${id}`)
    d.tasks = await repo.list('tasks', recent, sql`id,user_id,kind,status,cost,prompt,style,output,error,
      provider,conversation_id,created_at,finished_at`)
    d.orders = await repo.list('orders', recent)
    d.tickets = await repo.list('tickets', sql`${mine} ${newest} LIMIT 25`)
    const tickets = new Map(d.tickets.map(t => [t.id, t]))
    for (const t of d.tickets) t.messages = []
    if (tickets.size) {
      const messages = await repo.rows(sql`SELECT ticket_id,user_id,body,created_at FROM (
        SELECT *, ROW_NUMBER() OVER (PARTITION BY ticket_id ORDER BY created_at DESC,id DESC) AS pos
        FROM ticket_messages WHERE ticket_id IN (${sql.join([...tickets.keys()].map(key => sql`${key}`), sql`,`)})
      ) AS recent_messages WHERE pos<=50 ORDER BY pos DESC`)
      for (const m of messages) tickets.get(String(m.ticket_id))?.messages.push({
        userId: String(m.user_id), body: String(m.body), createdAt: Number(m.created_at),
      })
    }
    d.withdrawals = await repo.list('withdrawals', recent)
    d.timeline = await repo.list('timelineEvents', recent)
    d.ownSubmissions = await repo.list('submissions', recent)
    if (platform) s.agents = await repo.list('agentTokens', recent,
      sql`id,user_id,name,scopes_json,expires_at,created_at,revoked_at`)
  }
}

// 将本次涉及的实体映射到各自的主键。未加载的子表保持原样。
function project(s: SelectedRecords, now: number) {
  const set = new Changes()
  const d = s.domain
  for (const user of s.users) set.add('users', {
    ...user, passwordHash: s.passwords[user.id], disabledAt: s.disabled[user.id],
  })
  for (const item of s.sessions) set.add('sessions', { createdAt: now, ...item })
  for (const item of s.codes) set.add('verificationCodes', { createdAt: now, ...item })
  for (const role of s.roles) {
    set.add('roles', role)
    for (const userId of role.memberIds) set.add('userRoles', { roleId: role.id, userId })
  }
  for (const agent of s.agents) set.add('agentTokens', agent)
  for (const item of s.approvals) {
    const userId = s.agents.find(a => a.id === item.agentId)?.userId
    set.add('approvals', { userId, ...item })
  }
  for (const item of s.receipts) set.add('idempotencyReceipts', item)
  for (const [id, value] of Object.entries(s.credentials ?? {})) set.add('credentials', { id, ...value, updatedAt: now })
  for (const key of ['settings', 'policy'] as const) {
    if (d[key]) set.add('appConfig', { key, value: d[key], updatedAt: now })
  }
  d.catalog?.forEach((plan, sortOrder) => set.add('plans', { sortOrder, ...plan }))
  for (const item of d.subscriptions) set.add('subscriptions', item)
  for (const item of d.orders) set.add('orders', { currency: 'USD', ...item })
  for (const item of d.memberships ?? []) set.add('memberships', item)
  for (const item of d.batches) set.add('creditBatches', { refunded: false, ...item })
  for (const item of d.ledger) set.add('creditLedger', item)
  for (const task of d.tasks) {
    set.add('tasks', task)
    for (const hold of task.holds) set.add('taskHolds', { taskId: task.id, ...hold })
  }
  for (const item of d.posts) set.add('posts', item)
  for (const item of d.tickets) {
    set.add('tickets', item)
    for (const message of item.messages) set.add('ticketMessages', { id: crypto.randomUUID(), ticketId: item.id, ...message })
  }
  for (const item of d.submissions) set.add('submissions', item)
  for (const item of d.referrals) set.add('referrals', item)
  for (const item of d.codes) {
    set.add('redeemCodes', { ...item, limitCount: item.limit, usedCount: item.usedCount ?? item.usedBy.length })
    for (const userId of item.usedBy) set.add('redeemClaims', { code: item.code, userId, claimedAt: now })
  }
  for (const item of d.withdrawals) set.add('withdrawals', item)
  for (const item of d.timeline) set.add('timelineEvents', item)
  for (const item of d.outbox) set.add('inboxMessages', item)
  for (const item of s.audit) set.add('auditLogs', item)
  for (const item of s.deliveries) set.add('outboxDeliveries', { payload: {}, ...item })
  return set
}

export function read(db: RelationalDb, load: Load) {
  return access(db, async repo => {
    const q = new Selection(repo, db)
    await load(q)
    return q.s
  })
}

export function write<T>(db: RelationalDb, load: Load, change: (records: SelectedRecords) => T) {
  return access(db, async repo => {
    const q = new Selection(repo, db)
    await load(q)
    const { s, now } = q
    const before = project(s, now)
    const users = new Set(s.users.map(u => u.id))
    const orders = new Map(s.domain.orders.map(o => [o.id, o.status]))
    const result = change(s)
    const spaces = new Changes()
    for (const user of s.users) {
      if (users.has(user.id)) continue
      const id = crypto.randomUUID()
      q.spaces.set(user.id, id)
      spaces.add('workspaces', { id, name: user.name, kind: 'personal', ownerUserId: user.id, createdAt: user.createdAt })
      spaces.add('workspaceMembers', { workspaceId: id, userId: user.id, role: 'owner' })
      if (!s.ownerId && !s.domain.catalog) s.domain.catalog = catalog(s.domain)
    }
    for (const channel of db.policy?.channels ?? []) {
      const enqueue = (operation: string) => s.deliveries.push({
        id: crypto.randomUUID(), operation, channel, attempts: 0, status: 'pending', createdAt: now, nextAt: now,
      })
      for (const event of s.audit) {
        if (['auth.register', 'ticket.open', 'affiliate.withdraw', 'submission.create'].includes(event.operation))
          enqueue(event.operation)
      }
      for (const order of s.domain.orders) {
        if (orders.get(order.id) !== order.status && order.status !== 'pending') enqueue('order.' + order.status)
      }
    }
    const after = project(s, now)
    const next = new Changes()
    if (!spaces.entries.size) for (const [key, entry] of after.entries) {
      if (entry.key === 'plans' && !before.entries.has(key)) {
        const [max] = await repo.rows(sql`SELECT COALESCE(MAX(sort_order), -1) AS n FROM plans`)
        entry.row.sort_order = Number(max.n) + 1
      }
    }
    for (const [key, entry] of after.entries) if (entry.key === 'users') next.entries.set(key, entry)
    for (const [key, entry] of spaces.entries) next.entries.set(key, entry)
    for (const [key, entry] of after.entries) {
      next.entries.set(key, entry)
      const { row } = entry
      if (!before.entries.has(key) && row.user_id && row.user_id !== 'system' &&
          columns(entry.key).some(c => c.name === 'workspace_id')) await q.space(String(row.user_id))
    }
    repo.writes.push(...before.diff(next, Date.now(), q.spaces))
    return result
  })
}

// 按环境管理的管理员与手工授权分开。配置轮换时清理旧所有者的所有入口。
export async function reconcile(db: RelationalDb) {
  if (!db.policy) return
  const email = db.policy.adminEmail ?? ''
  await access(db, async repo => {
    const [prior] = await repo.rows(sql`SELECT value_json FROM app_config WHERE key='adminEmail'`)
    if (prior?.value_json === JSON.stringify(email)) return
    const old = prior ? JSON.parse(String(prior.value_json)) : ''
    if (old) {
      const q = new Selection(repo, db)
      const [user] = await q.users(sql`WHERE email=${old}`)
      if (user) {
        await q.security(user.id, true)
        const before = project(q.s, q.now)
        q.s.users[0].role = 'user'
        q.s.sessions = []
        q.s.codes = []
        for (const agent of q.s.agents) agent.revokedAt = q.now
        for (const group of q.s.roles) {
          group.memberIds = group.memberIds.filter(id => id !== user.id)
          group.revision++
          group.updatedAt = q.now
        }
        repo.writes.push(...before.diff(project(q.s, q.now), q.now, q.spaces))
      }
    }
    if (email) {
      const [owner] = await repo.rows(sql`SELECT id FROM users WHERE email=${email} AND verified`)
      if (owner) repo.writes.push({ query: sql`UPDATE users SET role='admin' WHERE id=${owner.id}`, expected: 1 })
    }
    const row = { key: 'adminEmail', value_json: JSON.stringify(email), updated_at: Date.now() }
    repo.writes.push({ query: prior ? sql`UPDATE app_config SET value_json=${row.value_json}, updated_at=${row.updated_at}
      WHERE key='adminEmail' AND value_json=${prior.value_json}` : insert('appConfig', row), expected: 1 })
  })
}

// 定时任务按工作区释放超时预占。发现与处理之间任务可能已完成，事务内重新筛选。
export async function maintain(db: RelationalDb) {
  const now = Date.now()
  await db.prune(now)
  const due = await access(db, async repo => {
    for (const [table, key, condition] of [
      ['sessions', 'digest', sql`expires_at<=${now}`],
      ['verification_codes', 'digest', sql`expires_at<=${now}`],
      ['idempotency_receipts', 'key', sql`expires_at<=${now}`],
      ['audit_logs', 'id', sql`id IN (SELECT id FROM audit_logs ${newest} LIMIT 100 OFFSET 1000)`],
      ['outbox_deliveries', 'id', sql`id IN (SELECT id FROM outbox_deliveries WHERE status='sent' ${newest} LIMIT 100 OFFSET 100)`],
    ] as const) {
      const column = sql.identifier(key), source = sql.identifier(table)
      const range = sql`SELECT ${column} FROM ${source} WHERE ${condition} ORDER BY ${column} LIMIT 100`
      const expected = (await repo.rows(range)).length
      if (expected) repo.writes.push({ query: sql`DELETE FROM ${source} WHERE ${column} IN (${range})`, expected })
    }
    return db.mode === 'sandbox' ? [] : repo.rows(sql`SELECT DISTINCT user_id FROM tasks WHERE ${overdue(now)} LIMIT 8`)
  })
  for (const { user_id } of due) {
    await write(db, q => q.wallet(String(user_id)), s => {
      expire(s.domain, Date.now())
      for (const task of s.domain.tasks) settle(s.domain, task, Date.now(), false, '等待生成超时')
    })
  }
}
