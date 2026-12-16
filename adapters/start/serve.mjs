import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { Hono } from 'hono'
import start from './dist/server/server.js'

const app = new Hono()
app.use('*', async (ctx, next) => {
  await next()
  ctx.header('referrer-policy', 'no-referrer')
  ctx.header('x-content-type-options', 'nosniff')
  ctx.header('x-frame-options', 'DENY')
})
app.use('*', serveStatic({ root: './dist/client' }))
app.all('*', ctx => start.fetch(ctx.req.raw))
const hostname = process.env.HOST || '127.0.0.1'
// 使用 Node 原生 Request/Response，保持 Start 对响应类型的判定一致。
serve({ overrideGlobalObjects: false, fetch: app.fetch, hostname, port: Number(process.env.PORT || 3100) },
  ({ port }) => console.log('TanStack Start http://' + hostname + ':' + port))
