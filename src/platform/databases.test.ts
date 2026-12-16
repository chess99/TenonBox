import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import { localStore, sqliteStore } from './local.ts'
import { createLimits, createState, seed, type Store } from './storage.ts'
import { mysqlDriver, type Pool } from './mysql.ts'
import { tursoStore } from './turso.ts'
import { backup, restore, verify } from './backup.ts'
import { initial } from '../domain/model.ts'

async function contract(store: Store) {
  assert.equal((await store.load()).version, 0)
  const texts = ['榫盒 🍊\n\'abc\'', '第二份快照']
  const results = await Promise.all(texts.map(body => store.save(0, body)))
  assert.equal(results.filter(Boolean).length, 1)
  assert.equal((await store.load()).body, texts[results.indexOf(true)])
  assert.equal(await store.save(0, '冲突'), false)
  assert.equal((await store.load()).version, 1)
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
  await contract(await localStore({ DATABASE_URL: 'libsql://demo.invalid', TURSO_AUTH_TOKEN: 'private' }))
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
      translated = sql.includes('tenon_state') ? createState : createLimits
    }
    if (sql.startsWith('INSERT INTO tenon_state')) translated = seed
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

const snapshot = () => {
  const user = { id: 'u', email: 'private@example.org', name: '用户', verified: true, role: 'user', createdAt: 1 }
  const session = { userId: 'u', digest: 'sensitive', expiresAt: Date.now() + 600000 }
  return 'sandbox\n' + JSON.stringify({
    domain: initial(), users: [user], passwords: {}, sessions: [session], codes: [{ ...session, purpose: 'reset' }],
    agents: [{ ...session, id: 'a', name: 'key', createdAt: 1, scopes: ['workspace.read'] }],
    approvals: [], audit: [], receipts: [],
  })
}

test('快照篡改和错误口令无法解密，跨环境、非空库及并发恢复受保护', async t => {
  const source = sqliteStore(':memory:')
  const target = sqliteStore(':memory:')
  t.after(async () => { await source.close?.(); await target.close?.() })
  const password = crypto.randomUUID()
  await source.save(0, snapshot())
  const bytes = await backup(source, password)
  assert(!bytes.includes('private@example.org'))
  const damaged = Buffer.from(bytes)
  damaged[damaged.length - 1] ^= 1
  assert.throws(() => verify(damaged, password))
  assert.throws(() => verify(bytes, crypto.randomUUID()))
  const archive = verify(bytes, password)
  await assert.rejects(restore(target, archive, false))
  assert.equal((await target.load()).version, 0)
  const outcomes = await Promise.allSettled([restore(target, archive, true), restore(target, archive, true)])
  assert.equal(outcomes.filter(v => v.status === 'fulfilled').length, 1)
  await assert.rejects(restore(target, archive, true))
  const state = JSON.parse((await target.load()).body.slice('sandbox\n'.length))
  assert.equal(state.users[0].id, 'u')
  assert.deepEqual(state.sessions, [])
  assert.deepEqual(state.codes, [])
  assert(state.agents[0].revokedAt)
})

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
  const source = sqliteStore(env.TENON_DATA_DIR)
  await source.save(0, snapshot())
  await source.close?.()
  const cli = (command: string) => spawnSync(process.execPath, ['src/platform/backup.ts', command, filename], {
    encoding: 'utf8', env, windowsHide: true,
  })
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
