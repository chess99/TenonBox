import assert from 'node:assert/strict'
import { createApi, isolated, type Settings } from './api.ts'
import { sqliteStore } from './local.ts'
import { sql } from 'drizzle-orm'
import { read as select } from './db/select.ts'
import type { RelationalDb } from './storage.ts'
import { available } from './features.ts'

export const read = (db: RelationalDb) => select(db, async q => {
  await q.roles(sql`1=1`)
  q.s.approvals = await q.repo.list('approvals', sql`ORDER BY created_at DESC`) // @only agents
  q.s.deliveries = await q.repo.list('outboxDeliveries', sql``)
  q.s.audit = await q.repo.list('auditLogs', sql``)
  q.s.domain.orders = await q.repo.list('orders', sql``) // @only billing
  q.s.domain.posts = await q.repo.list('posts', sql``) // @only content
})

export const origin = 'https://localhost'
export const person = { email: 'owner@example.org', name: '橙子', password: 'Unique-Password-For-Tests' }
export const other = { ...person, email: 'user@example.org' }
export async function fixture(env: Settings = { TENON_SANDBOX: 'true' }) {
  const db = await sqliteStore(':memory:', env.TENON_SANDBOX === 'true' ? 'sandbox' : 'production')
  const handle = createApi(db, env)
  const execute = (path: string, data?: object, headers: Record<string, string> = {}) =>
    handle(new Request(origin + '/api/' + path, {
      method: data ? 'POST' : 'GET',
      headers: { origin, 'content-type': 'application/json', 'idempotency-key': crypto.randomUUID(), ...headers },
      body: data && JSON.stringify(data),
    }))
  const register = async (data: typeof person & { ref?: string } = person) => {
    const result = await execute('auth/register', data)
    assert.equal(result.status, 200)
    const cookie = result.headers.get('set-cookie')!
    assert.match(cookie, /HttpOnly; SameSite=Lax;.*Secure/)
    return { headers: { cookie: cookie.split(';')[0] }, ...await result.json() }
  }
  return { db, execute, register, store: isolated(db, env) }
}

export const restrictedLists = ['submission.list', 'affiliate.withdrawals', 'redeem.list', 'approval.list',
  'audit.list', 'delivery.list', 'agent.list', 'admin.accounts', 'admin.activity', 'admin.roles', 'billing.plans'].filter(available)
