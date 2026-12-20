import { Pool } from 'pg'
import { openPostgres } from './runtime.pg.ts'
import type { EnvMode } from './bootstrap.ts'

// Construct inside a request or scheduled invocation. A checked-out client is reused
// inside its transaction, then closed on release; Hyperdrive owns cross-request pooling.
export async function openHyperdrive(binding: { connectionString: string }, mode: EnvMode) {
  const pool = new Pool({ connectionString: binding.connectionString, max: 2, maxUses: 1,
    connectionTimeoutMillis: 8000, idleTimeoutMillis: 100, allowExitOnIdle: true })
  const released = new WeakSet<object>()
  pool.on('release', (error, client) => { if (!error) released.add(client) })
  pool.on('error', (error, client) => {
    // With maxUses=1 pg closes the socket after a successful release. workerd can
    // report that same intentional close asynchronously; an active query still rejects.
    if (released.has(client) && error.message === 'This socket has been closed.') return
    console.error('数据库连接中断')
  })
  try { return { ...await openPostgres(pool, mode, true), close: () => pool.end() } }
  catch (error) { await pool.end(); throw error }
}
