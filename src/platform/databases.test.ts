import { enabled } from '../product.ts'
import * as schema from './db/schema.sqlite.ts'
import { getTableName } from 'drizzle-orm'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import { localStore, sqliteStore } from './local.ts'
import { write } from './db/select.ts'
import { mysqlDriver, type Pool } from './mysql.ts'
import { tursoStore } from './turso.ts'
import { backup, restore, verify, snapshot } from './backup.ts'


async function contract(store: Awaited<ReturnType<typeof tursoStore>>) {
  assert.equal(await store.get('one'), undefined)
  const texts = ["榫盒 🍊\n'abc'", '第二个值']
  const results = await Promise.all(texts.map(value => store.create('one', value)))
  assert.equal(results.filter(Boolean).length, 1)
  assert.equal(await store.get('one'), texts[results.indexOf(true)])
  assert.equal(await store.create('one', '冲突'), false)
  assert.equal(await store.get('one'), texts[results.indexOf(true)])
  const until = Date.now() + 60000
  const counters = await Promise.all(Array.from({ length: 8 }, () => store.count('test', until)))
  assert.deepEqual(counters.sort((a, b) => a - b), [1, 2, 3, 4, 5, 6, 7, 8])
}

test('Turso HTTP v3 参数编码、竞争写入与原子限流', async t => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  t.mock.method(globalThis, 'fetch', async (url: URL, init: RequestInit) => {
    assert.equal(url.href, 'https://demo.invalid/v3/pipeline')
    assert.equal(new Headers(init.headers).get('authorization'), 'Bearer private')
    assert.equal(init.redirect, 'error')
    const { requests } = JSON.parse(String(init.body))
    assert.equal(requests.pop().type, 'close')
    const results = requests.map(({ stmt }: { stmt: { sql: string; args: { type: string; value: string }[] } }) => {
      const args = stmt.args.map(v => v.type === 'integer' ? Number(v.value) : v.value)
      const statement = db.prepare(stmt.sql)
      const rows = statement.all(...args).map(row => Object.values(row).map(v => ({
        type: typeof v === 'number' ? 'integer' : 'text', value: String(v),
      })))
      const affected_row_count = Number(db.prepare('SELECT changes() AS n').get()!.n)
      return { type: 'ok', response: { type: 'execute', result: { rows, affected_row_count } } }
    })
    return Response.json({ results: [...results, { type: 'ok', response: { type: 'close' } }] })
  })
  await assert.rejects(tursoStore('http://demo.invalid', 'private'))
  await assert.rejects(tursoStore('libsql://demo.invalid'))
  await assert.rejects(tursoStore('libsql://demo.invalid/?token=private', 'private'))
  await assert.rejects(localStore({ DATABASE_URL: 'libsql://demo.invalid', TURSO_AUTH_TOKEN: 'private' }))
  await contract(await tursoStore('libsql://demo.invalid', 'private'))
})

test('MySQL 驱动契约，事务计数失败需回滚并归还连接', async () => {
  const db = new DatabaseSync(':memory:')
  let unlock = () => {}
  let queue = Promise.resolve()
  let fail = false
  let releases = 0
  const execute: Pool['execute'] = async (sql, args = []) => {
    let translated = sql
    if (sql.startsWith('CREATE TABLE')) {
      assert(sql.includes('ENGINE=InnoDB'))
      translated = sql.includes('app_config') ? 'CREATE TABLE app_config(config_key TEXT PRIMARY KEY, value_json TEXT, updated_at INTEGER)' :
        'CREATE TABLE tenon_limits(id TEXT PRIMARY KEY, hits INTEGER, until_ms INTEGER)'
    }
    if (sql.startsWith('INSERT IGNORE')) translated = sql.replace('INSERT IGNORE','INSERT OR IGNORE')
    if (sql.startsWith('INSERT INTO tenon_limits')) {
      assert(sql.includes('ON DUPLICATE KEY UPDATE hits=hits+1'))
      translated = sql.replace('ON DUPLICATE KEY UPDATE', 'ON CONFLICT(id) DO UPDATE SET')
    }
    if (fail && sql.startsWith('SELECT hits')) throw new Error('计数查询失败')
    const stmt = db.prepare(translated)
    return [sql.startsWith('SELECT') ? stmt.all(...args) : { affectedRows: stmt.run(...args).changes }, {}]
  }
  const store = await mysqlDriver({
    execute, async end() { db.close() },
    async getConnection() {
      const pending = queue
      let next!: () => void
      queue = new Promise<void>(resolve => { next = resolve })
      await pending
      unlock = next
      return {
        execute, async beginTransaction() { db.exec('BEGIN') },
        async commit() { db.exec('COMMIT') }, async rollback() { db.exec('ROLLBACK') },
        release() { releases++; unlock() },
      }
    },
  })
  try {
    await contract(store)
    fail = true
    await assert.rejects(store.count('test', Date.now() + 60000))
    fail = false
    assert.equal(await store.count('test', Date.now() + 60000), 9)
    assert.equal(releases, 10)
  } finally { await store.close?.() }
})

async function seed(source: Awaited<ReturnType<typeof sqliteStore>>) {
  await write(source, async () => {}, s => {
    const session = { userId: 'u', digest: 'sensitive', expiresAt: Date.now() + 600000 }
    s.users.push({ id: 'u', email: 'private@example.org', name: '用户', verified: true, role: 'user', createdAt: 1 })
    s.sessions.push(session)
    s.codes.push({ ...session, purpose: 'reset' })
    if (enabled('agents')) s.agents.push({ ...session, id: 'a', name: 'key', createdAt: 1, scopes: ['workspace.read'] })
  })
}

test('快照篡改和错误口令无法解密，跨环境、非空库及并发恢复受保护', async t => {
  const source = await sqliteStore(':memory:')
  const target = await sqliteStore(':memory:')
  t.after(async () => { await source.close?.(); await target.close?.() })
  const password = crypto.randomUUID()
  await assert.rejects(backup(source, password), /数据库为空/)
  await seed(source)
  const bytes = await backup(source, password)
  assert(!bytes.includes('private@example.org'))
  const damaged = Buffer.from(bytes)
  damaged[damaged.length - 1] ^= 1
  assert.throws(() => verify(damaged, password))
  assert.throws(() => verify(bytes, crypto.randomUUID()))
  const archive = verify(bytes, password)
  await assert.rejects(restore(target, archive, false))
  assert.equal((await snapshot(target)).users.length, 0)
  assert.equal(bytes.subarray(0, 8).toString(), 'TENONDB2')
  assert.deepEqual(Object.keys(archive.tables).sort(), Object.values(schema).map(getTableName).sort())
  const broken = structuredClone(archive)
  broken.tables.workspaces[0].version = -1
  await assert.rejects(restore(target, broken, true))
  delete broken.tables.workspaces[0].version
  if (enabled('agents')) broken.tables.agent_tokens[0].workspace_id = 'absent'
  else broken.tables.workspace_members[0].workspace_id = 'absent'
  await assert.rejects(restore(target, broken, true))
  delete archive.tables.workspaces[0].version
  delete archive.tables.schema_migrations
  if (enabled('agents')) delete archive.tables.agent_tokens[0].credential_version
  const history = (await snapshot(target)).schema_migrations
  const outcomes = await Promise.allSettled([restore(target, archive, true), restore(target, archive, true)])
  assert.equal(outcomes.filter(v => v.status === 'fulfilled').length, 1)
  await assert.rejects(restore(target, archive, true))
  const state = await snapshot(target)
  assert.deepEqual(state.schema_migrations, history)
  assert.equal(state.users[0].id, 'u')
  assert.equal(state.workspaces[0].version, 0)
  assert.deepEqual(state.sessions, [])
  assert.deepEqual(state.verification_codes, [])
  if (enabled('agents')) assert(state.agent_tokens[0].revoked_at)
})

// @module billing
test('退款迁移之前的安装表与保留表备份均可恢复；有迁移记录的订单不能丢失请求凭据列', {
  skip: !enabled('billing'),
}, async t => {
  const source = await sqliteStore(':memory:')
  t.after(() => source.close())
  await seed(source)
  await write(source, async () => {}, s => { s.domain.orders.push({ userId: 'u', createdAt: 5, id: 'old',
    planId: 'spark', credits: 100, interval: 'once', status: 'paid', reference: 'stripe:pi_old', amount: 900 }) })
  const pw = crypto.randomUUID()
  const archive = verify(await backup(source, pw), pw)
  for (const retained of [false, true]) {
    const target = await sqliteStore(':memory:')
    t.after(() => target.close())
    const old = structuredClone(archive)
    const rows = old.tables.orders
    delete rows[0].stripe_refund_json
    if (retained) { delete old.tables.orders; old.retained = { orders: rows } }
    await assert.rejects(restore(target, old, true))
    old.tables.schema_migrations = old.tables.schema_migrations.filter(row => row.id !== '0005_stripe_refund')
    await restore(target, old, true)
    const [row] = (await snapshot(target)).orders
    assert.equal(row.stripe_refund_json, null)
    assert.equal(row.reference, 'stripe:pi_old')
    assert.equal(row.status, 'paid')
  }
})

test('campaign backup restores paused state and gates; older backup preserves unnamed codes', { skip: !enabled('billing') }, async t => {
  const source = await sqliteStore(':memory:')
  const target = await sqliteStore(':memory:')
  const older = await sqliteStore(':memory:')
  t.after(async () => { await source.close(); await target.close(); await older.close() })
  await seed(source)
  const now = Date.now()
  const legacy = { code: 'UNNAMED', amount: 3, limit: 4, expiresAt: now + 60_000, usedBy: ['u'] }
  await write(source, async () => {}, s => { s.domain.codes.push(legacy) })
  const password = crypto.randomUUID()
  const oldArchive = verify(await backup(source, password), password)
  const damagedTrial = structuredClone(oldArchive)
  delete damagedTrial.tables.trial_invitations
  await assert.rejects(restore(older, damagedTrial, true))
  delete oldArchive.tables.trial_invitations
  oldArchive.tables.schema_migrations = oldArchive.tables.schema_migrations.filter(row => row.id !== '0006_trial_invitations')
  const oldRows = oldArchive.tables.redeem_codes
  delete oldRows[0].campaign_id
  // Exercise legacy data found in the retained billing tables of a smaller deployment.
  delete oldArchive.tables.redeem_codes
  oldArchive.retained = { redeem_codes: oldRows }
  delete oldArchive.tables.redeem_campaigns
  delete oldArchive.tables.redeem_campaign_claims
  await restore(older, oldArchive, true)
  const oldState = await snapshot(older)
  assert.equal(oldState.redeem_codes[0].campaign_id, null)
  assert.equal(oldState.redeem_claims[0].code, legacy.code)
  assert.deepEqual(oldState.redeem_campaigns, [])
  await write(source, async () => {}, s => {
    s.domain.redeemCampaigns = [{ id: 'campaign', name: 'Synth', status: 'paused', policy: 'once', createdAt: now }]
    s.domain.codes.push({ ...legacy, code: 'NAMED', campaignId: 'campaign' })
    s.domain.redeemCampaignClaims = [{ campaignId: 'campaign', userId: 'u', code: 'NAMED' }]
    s.domain.batches.push({ id: 'named-grant', userId: 'u', createdAt: now, remaining: legacy.amount, spent: 0 })
    s.domain.redeemClaims = [{ code: 'NAMED', userId: 'u', claimedAt: now, rights: { grantId: 'named-grant' } }]
  })
  const archive = verify(await backup(source, password), password)
  const installed = verify(await backup(source, password, { scope: 'installed' }), password)
  assert.deepEqual(installed.tables.redeem_claims, archive.tables.redeem_claims)
  assert.equal(archive.tables.redeem_claims.find(row => row.code === legacy.code)?.rights_json, null)
  const named = archive.tables.redeem_claims.find(row => row.code === 'NAMED')!
  assert.equal(named.claimed_at, now)
  assert.deepEqual(JSON.parse(String(named.rights_json)), { grantId: 'named-grant' })
  const broken = structuredClone(archive)
  broken.tables.redeem_campaign_claims[0].code = legacy.code
  await assert.rejects(restore(target, broken, true))
  const badRights = structuredClone(installed)
  badRights.tables.credit_batches = badRights.tables.credit_batches.filter(row => row.id !== 'named-grant')
  await assert.rejects(restore(target, badRights, true))
  await restore(target, installed, true)
  const result = await snapshot(target)
  assert.deepEqual(result.redeem_claims.map(row=>({...row})), archive.tables.redeem_claims)
  assert.equal(result.redeem_campaigns[0].status, 'paused')
  assert.deepEqual(result.redeem_campaign_claims.map(row => ({ ...row })), archive.tables.redeem_campaign_claims)
  assert.equal(result.redeem_codes.find(row => row.code === 'NAMED')?.expires_at, legacy.expiresAt)
})
// @end

test('原生 Node 备份命令只创建新文件，离线校验不连接数据库', async t => {
  const dir = resolve('.data')
  mkdirSync(dir, { recursive: true })
  const root = mkdtempSync(join(dir, 'backup-test-'))
  t.after(() => {
    assert(resolve(root).startsWith(dir + sep + 'backup-test-'))
    rmSync(root, { recursive: true, force: true })
  })
  const filename = join(root, 'snapshot.tenon')
  const env = { ...process.env, DATABASE_URL: '', TENON_SANDBOX: 'true', TENON_BACKUP_PASSWORD: crypto.randomUUID(),
    TENON_DATA_DIR: join(root, 'source') }
  const source = await sqliteStore(env.TENON_DATA_DIR)
  await seed(source)
  await source.close?.()
  const cli = (command: string, file = filename, ...args: string[]) =>
    spawnSync(process.execPath, ['src/platform/backup.ts', command, file, ...args], {
      encoding: 'utf8', env, windowsHide: true,
    })
  for (const scope of ['all', 'installed']) {
    const file = join(root, scope + '.tenon')
    const result = cli('backup', file, '--scope', scope)
    assert.equal(result.status, 0, result.stderr)
    assert.equal(JSON.parse(result.stdout).scope, scope)
    assert.equal(verify(readFileSync(file), env.TENON_BACKUP_PASSWORD).scope, scope)
  }
  assert.equal(cli('backup').status, 0)
  const original = readFileSync(filename)
  assert.equal(cli('backup').status, 1)
  assert(readFileSync(filename).equals(original))
  env.DATABASE_URL = 'invalid:'
  assert.equal(cli('verify').status, 0)
  env.DATABASE_URL = ''
  env.TENON_DATA_DIR = join(root, 'target')
  assert.equal(cli('restore').status, 0)
  assert.equal(cli('restore').status, 1)
})
