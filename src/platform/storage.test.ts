import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import { d1Store, type Database, transaction } from './storage.ts'
import { sqliteStore } from './local.ts'

// 用同一 SQL 引擎模拟 D1 批事务。真实绑定另由 tests/matrix.mjs 执行验收。
test('D1 从单行升级到分块，支持跨代理对、竞争写入及失败回滚', async t => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  const driver = {
    prepare(sql: string) {
      return { sql, values: [] as string[], bind(...values: string[]) { this.values = values; return this } }
    },
    async batch(statements: { sql: string; values: string[] }[]) {
      db.exec('BEGIN')
      try {
        const result = statements.map(({ sql, values }) => {
          const stmt = db.prepare(sql)
          if (sql.startsWith('SELECT')) return { results: stmt.all(...values), meta: { changes: 0 } }
          return { results: [], meta: stmt.run(...values) }
        })
        db.exec('COMMIT')
        return result
      } catch (e) { db.exec('ROLLBACK'); throw e }
    },
  }
  const store = await d1Store(driver as unknown as Database)
  db.exec("UPDATE tenon_state SET version=1, body='old' WHERE id=1")
  assert.equal((await store.load()).body, 'old')
  const text = '树'.repeat(349999) + '🍀' + '海'.repeat(400000)
  assert(await store.save(1, text))
  assert.equal(await store.save(1, '丢失竞争'), false)
  assert.equal((await store.load()).body, text)
  db.exec("CREATE TRIGGER reject BEFORE INSERT ON tenon_chunks BEGIN SELECT RAISE(ABORT,'stop'); END")
  await assert.rejects(store.save(2, '写入异常'))
  assert.deepEqual(await store.load(), { version: 2, body: text })
})

test('并发事务不会丢失写入，异常不会提交', async t => {
  const store = sqliteStore(':memory:')
  t.after(async () => store.close?.())
  const increment = () => transaction(store, () => ({ value: 0 }), s => ++s.value)
  await Promise.all(Array.from({ length: 8 }, increment))
  await assert.rejects(transaction(store, () => ({ value: 0 }), s => { s.value++; throw Error('fail') }))
  assert.equal(JSON.parse((await store.load()).body).value, 8)
})
