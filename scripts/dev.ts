import { createServer, loadEnv } from 'vite'
import { nodeAPI } from '../src/platform/http.ts'

const env = { ...loadEnv('development', process.cwd(), ''), ...process.env }
const api = await nodeAPI(env, true)
const server = await createServer({
  server: { host: env.HOST || '127.0.0.1', port: Number(env.PORT || '5173') },
  plugins: [{
    name: 'tenonbox-api',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (req.url?.startsWith('/api/') || req.url === '/sitemap.xml') return api(req, res)
        next()
      })
    },
  }],
})
await server.listen()
server.printUrls()
