import { Writable } from 'node:stream'
import { startTaskTimer } from './jobs.ts'
import { maintain } from './db/select.ts'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { channels, flush } from './outbox.ts'
import { createApi, isolated, type Settings } from './api.ts'
import { renderPage } from './seo.ts'
import { localStore } from './local.ts'

export async function nodeAPI(env: NodeJS.ProcessEnv, dev = false) {
  const settings: Settings = { ...env, TENON_SANDBOX: env.TENON_SANDBOX ?? String(dev) }
  const store = await localStore({ ...env, TENON_SANDBOX: settings.TENON_SANDBOX })
  startTaskTimer(isolated(store, settings), settings)
  const handle = createApi(store, settings)
  setInterval(() => {
    void maintain(store).catch(() => console.error('过期记录清理失败'))
  }, 60_000).unref()
  if (channels(settings).length) {
    setInterval(() => {
      void flush(isolated(store, settings), settings).catch(() => console.error('通知任务暂时无法执行'))
    }, 15000).unref()
  }
  return async (req: IncomingMessage, res: ServerResponse, template?: string) => {
    try {
      const origin = env.APP_URL ? new URL(env.APP_URL).origin : 'http://' + req.headers.host
      if (template) {
        const html = await renderPage(template, new URL(origin + req.url), store, settings)
        return res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' }).end(html)
      }
      const headers = new Headers()
      for (const [key, value] of Object.entries(req.headers)) {
        if (value) headers.set(key, Array.isArray(value) ? value.join(', ') : value)
      }
      const chunks: Buffer[] = []
      let size = 0
      for await (const chunk of req) {
        size += chunk.length
        if (size > 256 * 1024) {
          res.writeHead(413, { 'content-type': 'application/json' }).end(JSON.stringify({ error: '请求体过大' }))
          return
        }
        chunks.push(chunk)
      }
      const request = new Request(origin + req.url, {
        headers, method: req.method,
        body: chunks.length ? new Uint8Array(Buffer.concat(chunks)) : undefined,
      })
      const response = await handle(request, req.socket.remoteAddress ?? 'unknown')
      response.headers.forEach((value, key) => {
        if (key !== 'set-cookie') res.setHeader(key, value)
      })
      if (response.headers.has('set-cookie')) res.setHeader('set-cookie', response.headers.getSetCookie())
      res.writeHead(response.status)
      if (response.body) await response.body.pipeTo(Writable.toWeb(res))
      else res.end()
    } catch {
      if (!res.headersSent) res.writeHead(500, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: '服务异常' }))
    }
  }
}
