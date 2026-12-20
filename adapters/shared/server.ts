import { startTaskTimer } from '../../src/platform/jobs.ts'
import { maintain } from '../../src/platform/db/select.ts'
import { createApi, isolated, type Settings } from '../../src/platform/api.ts'
import { localStore } from '../../src/platform/local.ts'
import { channels, flush } from '../../src/platform/outbox.ts'
import type { RelationalDb } from '../../src/platform/storage.ts'

export const settings: Settings = {
  ...process.env,
  TENON_SANDBOX: process.env.TENON_SANDBOX ?? String(process.env.NODE_ENV === 'development'),
}

type Instance = { store: RelationalDb; handle: ReturnType<typeof createApi> }
const cache = globalThis as typeof globalThis & { tenonboxAdapter?: Promise<Instance> }

// 路由入口共享一个连接池和通知定时器。首次访问时才初始化，构建不触及应用数据。
async function start() {
  const store = await localStore({ ...process.env, TENON_SANDBOX: settings.TENON_SANDBOX })
  startTaskTimer(isolated(store, settings), settings)
  setInterval(() => {
    void maintain(store).catch(() => console.error('过期记录清理失败'))
  }, 60_000).unref()
  if (channels(settings).length) {
    setInterval(() => {
      void flush(isolated(store, settings), settings).catch(() => console.error('通知任务暂时无法执行'))
    }, 15000).unref()
  }
  return { store, handle: createApi(store, settings) }
}
export function instance() {
  return cache.tenonboxAdapter ??= start().catch(error => { delete cache.tenonboxAdapter; throw error })
}

export function origin(headers: Headers) {
  if (settings.APP_URL) return new URL(settings.APP_URL).origin
  return new URL('http://' + (headers.get('host') || 'localhost:3000')).origin
}

export async function dispatch(request: Request) {
  const url = new URL(request.url)
  let body: ArrayBuffer | undefined
  if (request.body) {
    const reader = request.body.getReader()
    const chunks: Uint8Array<ArrayBuffer>[] = []
    let length = 0
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      length += value.byteLength
      if (length > 256 * 1024) {
        await reader.cancel()
        return Response.json({ error: '请求体过大' }, { status: 413 })
      }
      chunks.push(new Uint8Array(value))
    }
    body = await new Blob(chunks).arrayBuffer()
  }
  const forwarded = new Request(origin(request.headers) + url.pathname + url.search, {
    method: request.method, headers: request.headers, body,
  })
  // 仅在受控反向代理覆盖 X-Real-IP 时启用。默认不信任客户端提供的地址。
  const address = process.env.TENON_TRUST_PROXY === 'true' ? request.headers.get('x-real-ip') : null
  return (await instance()).handle(forwarded, address || 'adapter')
}
