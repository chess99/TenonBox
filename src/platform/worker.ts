import { resumeTasks } from './jobs.ts'
import { channels, flush } from './outbox.ts'
import { createApi, isolated, type Settings } from './api.ts'
import { renderPage } from './seo.ts'
import type { D1Database } from '@cloudflare/workers-types'
import { maintain } from './db/select.ts'
import { openD1 } from './db/runtime.ts'

type Bindings = Settings & { DB: D1Database; ASSETS: { fetch(req: Request): Promise<Response> } }
const databases = new WeakMap<D1Database, ReturnType<typeof openD1>>()
function database(env: Bindings) {
  let db = databases.get(env.DB)
  if (!db) {
    db = openD1(env.DB, env.TENON_SANDBOX === 'true' ? 'sandbox' : 'production')
      .catch(error => { databases.delete(env.DB); throw error })
    databases.set(env.DB, db)
  }
  return db
}
export default {
  async scheduled(_event: unknown, env: Bindings) {
    const db = isolated(await database(env), env)
    if (db.mode !== (env.TENON_SANDBOX === 'true' ? 'sandbox' : 'production')) throw new Error('数据库环境不匹配')
    await maintain(db)
    await Promise.all([resumeTasks(db, env), channels(env).length ? flush(db, env) : Promise.resolve()])
  },
  async fetch(request: Request, env: Bindings) {
    const url = new URL(request.url)
    const api = url.pathname.startsWith('/api/') || url.pathname === '/sitemap.xml'
    const asset = api ? null : await env.ASSETS.fetch(request)
    if (asset && (!asset.headers.get('content-type')?.includes('text/html') || asset.status !== 200)) return asset
    const store = database(env)
    if (asset) {
      const html = await renderPage(await asset.text(), url, await store, env)
      return new Response(html, { headers: {
        'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache',
        'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY',
      } })
    }
    return createApi(await store, env)(request, request.headers.get('CF-Connecting-IP') || 'unknown')
  },
}
