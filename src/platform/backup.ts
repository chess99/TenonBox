import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto'
import { readFile, realpath, writeFile } from 'node:fs/promises'
import { dirname, resolve, sep } from 'node:path'
import { localStore } from './local.ts'
import type { Snapshot, Store } from './storage.ts'

const signature = Buffer.from('TENONDB1')
type Archive = Snapshot & { createdAt: number }
type ArchiveState = { sessions: unknown[]; codes: unknown[]; agents: { revokedAt?: number }[] }

class ArchiveError extends Error {}
function ensure(condition: unknown, message: string): asserts condition {
  if (!condition) throw new ArchiveError(message)
}

function inspect(archive: Archive) {
  const invalid = '快照缺少必需的数据或使用不兼容的格式'
  ensure(archive && Number.isSafeInteger(archive.createdAt) && archive.createdAt > 0, invalid)
  ensure(Number.isSafeInteger(archive.version) && archive.version > 0 && typeof archive.body === 'string', invalid)
  const split = archive.body.indexOf('\n')
  const mode = archive.body.slice(0, split)
  ensure(split > 0 && (mode === 'sandbox' || mode === 'production'), invalid)
  const state = JSON.parse(archive.body.slice(split + 1))
  ensure(state && state.domain && state.passwords && typeof state.passwords === 'object' && !Array.isArray(state.passwords), invalid)
  for (const key of ['sessions', 'codes', 'users', 'agents', 'approvals', 'audit', 'receipts']) ensure(Array.isArray(state[key]), invalid)
  for (const key of ['orders', 'subscriptions', 'batches', 'ledger', 'tasks', 'posts', 'tickets', 'submissions',
    'referrals', 'codes', 'withdrawals', 'timeline', 'outbox']) ensure(Array.isArray(state.domain[key]), invalid)
  const users = new Set<string>()
  for (const user of state.users) {
    ensure(user && typeof user.email === 'string' && typeof user.id === 'string' && !users.has(user.id), invalid)
    users.add(user.id)
  }
  for (const agent of state.agents) ensure(agent && users.has(agent.userId) && typeof agent.digest === 'string', invalid)
  return { mode, state: state as ArchiveState }
}

function derive(password: string, salt: Buffer) {
  ensure(password.length >= 16, '请通过 TENON_BACKUP_PASSWORD 提供至少 16 个字符的独立备份口令')
  return scryptSync(password, salt, 32, { N: 65536, r: 8, p: 1, maxmem: 128 * 1024 * 1024 })
}

export async function backup(store: Store, password: string) {
  const snapshot = await store.load()
  ensure(snapshot.body, '数据库为空，没有可备份的应用数据')
  const archive: Archive = { ...snapshot, createdAt: Date.now() }
  inspect(archive)
  const salt = randomBytes(16)
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', derive(password, salt), iv)
  const header = Buffer.concat([signature, salt, iv])
  cipher.setAAD(header)
  const body = Buffer.concat([cipher.update(JSON.stringify(archive)), cipher.final()])
  return Buffer.concat([header, cipher.getAuthTag(), body])
}

export function verify(bytes: Buffer, password: string): Archive {
  ensure(bytes.length > 52 && bytes.subarray(0, 8).equals(signature), '快照格式不受支持')
  const key = derive(password, bytes.subarray(8, 24))
  const decoder = createDecipheriv('aes-256-gcm', key, bytes.subarray(24, 36))
  decoder.setAAD(bytes.subarray(0, 36))
  decoder.setAuthTag(bytes.subarray(36, 52))
  let archive: Archive
  try {
    const plain = Buffer.concat([decoder.update(bytes.subarray(52)), decoder.final()])
    archive = JSON.parse(plain.toString('utf8'))
  } catch { throw new ArchiveError('快照损坏或备份口令不正确') }
  inspect(archive)
  return archive
}

export async function restore(store: Store, archive: Archive, sandbox: boolean, preserveAgents = false) {
  const { mode, state } = inspect(archive)
  ensure(mode === (sandbox ? 'sandbox' : 'production'), '恢复环境与快照不一致')
  const target = await store.load()
  ensure(target.version === 0 && target.body === '', '目标库已有应用数据，已取消恢复')
  // 避免旧快照重新激活已注销的会话或已消费的邮件令牌。
  state.sessions = []
  state.codes = []
  if (!preserveAgents) for (const agent of state.agents) agent.revokedAt ??= Date.now()
  const next = mode + '\n' + JSON.stringify(state)
  ensure(await store.save(0, next), '恢复时检测到并发写入，目标库未被覆盖')
  const result = await store.load()
  ensure(result.version === 1 && result.body === next, '恢复后的数据发生变化，请暂停业务并复查目标库')
}

async function main([command, path, ...options]: string[]) {
  ensure(['backup', 'verify', 'restore'].includes(command) && path &&
    (!options.length || (command === 'restore' && options.length === 1 && options[0] === '--preserve-agents')),
  '用法 npm run db -- backup|verify|restore <快照文件> [--preserve-agents]')
  const password = process.env.TENON_BACKUP_PASSWORD || ''
  ensure(password.length >= 16, '请提供至少 16 个字符的 TENON_BACKUP_PASSWORD')
  let store: Store | undefined
  try {
    let bytes: Buffer
    if (command === 'backup') {
      const parent = await realpath(dirname(resolve(path)))
      for (const dir of ['public', 'dist/client', 'src']) {
        const root = resolve(dir)
        ensure(parent !== root && !parent.startsWith(root + sep), '禁止将备份保存到公开资源或源代码目录')
      }
      store = await localStore(process.env)
      bytes = await backup(store, password)
      await writeFile(path, bytes, { mode: 0o600, flag: 'wx', flush: true })
    } else bytes = await readFile(path)
    const archive = verify(bytes, password)
    const { mode } = inspect(archive)
    if (command === 'restore') {
      const sandbox = process.env.TENON_SANDBOX === 'true'
      ensure(mode === (sandbox ? 'sandbox' : 'production'), '恢复环境与快照不一致')
      store = await localStore(process.env)
      await restore(store, archive, sandbox, options.includes('--preserve-agents'))
    }
    console.log(JSON.stringify({ ok: true, command, mode, sourceVersion: archive.version, createdAt: archive.createdAt }))
  } finally { await store?.close?.() }
}

if (import.meta.main) {
  main(process.argv.slice(2)).catch(error => {
    const reason = error instanceof ArchiveError ? error.message :
      error?.code === 'EEXIST' ? '目标文件已存在，未覆盖' : '操作失败，请检查文件路径、权限及数据库连接'
    console.error(JSON.stringify({ ok: false, error: reason }))
    process.exitCode = 1
  })
}
