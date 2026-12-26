import { hostEnvironment } from './host-environment.mjs'
import { randomUUID } from 'node:crypto'

const port = Number(process.env.TENON_E2E_PORT ?? 4186)
if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('TENON_E2E_PORT 无效')
// Playwright 的 webServer.env 默认与父进程合并。在加载应用前隔离本机运行环境。
const system = hostEnvironment()
for (const key of Object.keys(process.env)) if (!(key in system)) delete process.env[key]
Object.assign(process.env, {
  NODE_ENV:'production', PORT:String(port), HOST:'127.0.0.1',
  TENON_SANDBOX:'true', TENON_DATA_DIR:'.data/test-' + randomUUID(), APP_URL:'http://127.0.0.1:' + port,
})
await import('../.output/server/index.mjs')
