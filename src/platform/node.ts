import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { resolve, extname, sep } from 'node:path'
import { nodeAPI } from './http.ts'

const api = await nodeAPI(process.env)
const client = resolve('dist/client')
const types: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.svg': 'image/svg+xml', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.ico': 'image/x-icon', '.json': 'application/json',
  '.woff2': 'font/woff2', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg',
  '.avif': 'image/avif', '.webmanifest': 'application/manifest+json', '.txt': 'text/plain; charset=utf-8',
}
const host = process.env.HOST || '127.0.0.1'
const port = Number(process.env.PORT || '3000')
createServer(async (req, res) => {
  res.setHeader('referrer-policy', 'no-referrer')
  res.setHeader('x-content-type-options', 'nosniff')
  res.setHeader('x-frame-options', 'DENY')
  if (req.url?.startsWith('/api/') || req.url === '/sitemap.xml') return api(req, res)
  if (req.method !== 'GET' && req.method !== 'HEAD') return res.writeHead(405).end()
  try {
    const path = decodeURIComponent(new URL(req.url!, 'http://localhost').pathname)
    const file = extname(path) ? resolve(client, '.' + path) : resolve(client, 'index.html')
    if (!file.startsWith(client + sep)) return res.writeHead(403).end()
    const bytes = await readFile(file)
    if (extname(file) === '.html') return api(req, res, bytes.toString())
    res.writeHead(200, {
      'content-type': types[extname(file)] || 'application/octet-stream',
      'cache-control': path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
    }).end(bytes)
  } catch { res.writeHead(404).end() }
}).listen(port, host, () => console.log('TenonBox http://' + host + ':' + port))
