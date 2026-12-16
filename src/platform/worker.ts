import { channels, flush } from './outbox.ts'
import { createApi, isolated, type Settings } from './api.ts'
import { renderPage } from './seo.ts'
import { d1Store, type Database } from './storage.ts'

type Bindings = Settings & { DB: Database; ASSETS: { fetch(req: Request): Promise<Response> } }
let store: ReturnType<typeof d1Store> | undefined
export default {
  async scheduled(_event: unknown, env: Bindings) {
    if (channels(env).length) await flush(isolated(await d1Store(env.DB), env), env)
  },
  async fetch(request: Request, env: Bindings) {
    const url = new URL(request.url)
    const api = url.pathname.startsWith('/api/') || url.pathname === '/sitemap.xml'
    const asset = api ? null : await env.ASSETS.fetch(request)
    if (asset && (!asset.headers.get('content-type')?.includes('text/html') || asset.status !== 200)) return asset
    store ??= d1Store(env.DB).catch(error => { store = undefined; throw error })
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
