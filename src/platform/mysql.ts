import { createPublicKey } from 'node:crypto'
// 仅用于驱动协议测试，业务入口不选择此驱动。
const prune = 'DELETE FROM tenon_limits WHERE until_ms < ?'

// 使用所需的最小驱动接口。省略可选依赖时，其他数据库仍可编译和运行。
interface Session {
  execute(sql: string, args?: (number | string)[]): Promise<[unknown, unknown]>
  beginTransaction(): Promise<void>
  commit(): Promise<void>
  rollback(): Promise<void>
  release(): void
}
export interface Pool {
  execute: Session['execute']
  getConnection(): Promise<Session>
  end(): Promise<void>
}

const init = [
  'CREATE TABLE IF NOT EXISTS app_config (config_key VARCHAR(128) PRIMARY KEY, value_json TEXT NOT NULL, updated_at BIGINT NOT NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4',
  'CREATE TABLE IF NOT EXISTS tenon_limits (id VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY, hits BIGINT UNSIGNED NOT NULL, until_ms BIGINT NOT NULL) ENGINE=InnoDB',
]
const increment = 'INSERT INTO tenon_limits (id,hits,until_ms) VALUES (?,1,?) ON DUPLICATE KEY UPDATE hits=hits+1'

export async function mysqlDriver(db: Pool) {
  try {
    for (const sql of init) await db.execute(sql)
  } catch (error) {
    await db.end()
    throw error
  }
  return {
    async create(key: string, value: string) {
      const [result] = await db.execute('INSERT IGNORE INTO app_config (config_key,value_json,updated_at) VALUES (?,?,1)', [key, value])
      return (result as { affectedRows: number }).affectedRows === 1
    },
    async get(key: string) {
      const [rows] = await db.execute('SELECT value_json FROM app_config WHERE config_key=?', [key])
      return (rows as { value_json: string }[])[0]?.value_json
    },
    async count(key: string, until: number) {
      if (Math.random() < 0.03) await db.execute(prune, [Date.now()])
      // MySQL 不支持这里用 RETURNING。持有同一连接和写锁，直到读出本次递增的值。
      const client = await db.getConnection()
      try {
        await client.beginTransaction()
        await client.execute(increment, [key, until])
        const [rows] = await client.execute('SELECT hits FROM tenon_limits WHERE id=?', [key])
        const count = Number((rows as { hits: number }[])[0].hits)
        await client.commit()
        return count
      } catch (error) {
        await client.rollback()
        throw error
      } finally { client.release() }
    },
    close: () => db.end(),
  }
}

export async function mysqlStore(url: URL, ca?: string, pem?: string) {
  const serverPublicKey = pem?.trim().replaceAll('\\n', '\n')
  if (serverPublicKey) {
    try {
      if (!/^-----BEGIN (?:RSA )?PUBLIC KEY-----/.test(serverPublicKey) ||
        createPublicKey(serverPublicKey).asymmetricKeyType !== 'rsa') throw new Error()
    } catch { throw new Error('MYSQL_SERVER_PUBLIC_KEY 需要可信的 PEM 格式 RSA 公钥') }
  }
  if (url.search || url.hash || url.pathname.length < 2) throw new Error('MySQL 连接串需指定数据库且不支持附加参数')
  const driver = 'mysql2/promise'
  const { createPool } = await import(/* webpackIgnore: true */ driver).catch(() => {
    throw new Error('未安装 MySQL 驱动，请使用 npm ci --include=optional')
  }) as { createPool(options: object): Pool }
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  return mysqlDriver(createPool({
    host: url.hostname.replace(/^\[|\]$/g, ''), port: Number(url.port || 3306),
    database: decodeURIComponent(url.pathname.slice(1)), user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password), charset: 'utf8mb4',
    connectTimeout: 8000, connectionLimit: 5,
    serverPublicKey, allowPublicKeyRetrieval: false,
    ssl: loopback && !ca ? undefined : { rejectUnauthorized: true, verifyIdentity: true, ...(ca && { ca }) },
  }))
}
