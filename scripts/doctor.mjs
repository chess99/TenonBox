import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { configuredOrigin } from '../src/contracts/site-origin.ts'
import { providers } from '../src/providers/index.ts'
import { enabled, product, validateProduct } from '../src/product.ts'

function doctor(production) {
  const env = process.env
  const checks = []
  const check = (name, ok, note) => checks.push({ name, ok: !!ok, ...(note && { note }) })
  const [major, minor] = process.versions.node.split('.').map(Number)
  check('Node.js 22.22+ LTS / 24.12+', (major === 22 && minor >= 22) || major > 24 || major === 24 && minor >= 12)
  check('依赖锁文件', existsSync('package-lock.json'))
  const require = createRequire(import.meta.url)
  const installed = ['vite', 'nitro', '@tanstack/react-start'].every(name => {
    try { require.resolve(name + '/package.json'); return true } catch { return false }
  })
  check('已安装 Start 构建依赖', installed)
  validateProduct(product)
  check('产品功能依赖', true)
  if (production) {
    check('关闭本地沙盒', env.TENON_SANDBOX !== 'true')
    const origin = configuredOrigin(env)
    check('HTTPS 公开地址 BETTER_AUTH_URL / APP_URL', origin?.startsWith('https://'))
    check('身份签名密钥 BETTER_AUTH_SECRET', (env.BETTER_AUTH_SECRET?.length ?? 0) >= 32,
      '仅检查本机变量长度。请使用专用高熵密钥。')
    check('管理员邮箱 ADMIN_EMAIL', /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(env.ADMIN_EMAIL ?? ''))
    const managed = env.TENON_SETTINGS_ENABLED === 'true'
    check('凭据管理开关', [undefined, 'true', 'false'].includes(env.TENON_SETTINGS_ENABLED))
    if (managed) check('凭据主密钥格式', /^[0-9a-f]{64}$/i.test(env.TENON_SETTINGS_KEY ?? ''),
      '未读取数据库或验证主密钥能否解密已有凭据')
    const serviceCheck = (name, ok) => check(name, ok, !ok && managed ? '环境配置不完整，数据库中的凭据尚未验证' : undefined)
    serviceCheck('邮件发送配置', env.RESEND_API_KEY && env.EMAIL_FROM)
    const connection = env.DATABASE_URL || env.TURSO_DATABASE_URL
    if (connection) {
      const url = URL.canParse(connection) ? new URL(connection) : null
      const remoteTurso = url && ['https:', 'libsql:'].includes(url.protocol) && !!url.hostname && !url.username &&
        !url.password && !url.search && !url.hash && ['', '/'].includes(url.pathname) && !!env.TURSO_AUTH_TOKEN
      check('关系数据库连接串', remoteTurso || url && ['postgres:', 'postgresql:'].includes(url.protocol) &&
        url.hostname && url.pathname.length > 1, 'Node 支持 PostgreSQL、Turso HTTPS/libsql 和本机 SQLite 目录')
    } else {
      const cfg = existsSync('wrangler.jsonc') ? readFileSync('wrangler.jsonc', 'utf8') : ''
      const id = cfg.match(/"database_id"\s*:\s*"([\da-f-]{36})"/i)?.[1]
      const hyperdrive = cfg.match(/"hyperdrive"\s*:\s*\[\s*(\{[^}]*\})/i)?.[1] ?? ''
      const hyperId = hyperdrive.match(/"id"\s*:\s*"([a-f\d]{32})"/i)?.[1]
      const hasHyperdrive = /"binding"\s*:\s*"HYPERDRIVE"/.test(hyperdrive) && hyperId && !/^0+$/.test(hyperId)
      check('数据库绑定无冲突', !(id && hasHyperdrive))
      check('持久化配置', hasHyperdrive || env.TENON_DATA_DIR && env.TENON_DATA_DIR !== ':memory:' ||
        id && id !== '00000000-0000-0000-0000-000000000000')
    }
    const services = providers(env)
    if (enabled('billing')) {
      check('关闭支付测试模式', env.PAYMENT_TEST_MODE !== 'true')
      serviceCheck('收款与回调凭据', services.payments.length > 0)
    }
    if (enabled('ai')) {
      serviceCheck('模型服务凭据', services.models.length || services.replicate.length || services.imageProviders?.length)
    }
  }
  return { ok: checks.every(v => v.ok), checks }
}

try {
  const args = process.argv.slice(2)
  if (args.some(arg => !['--production', '--json'].includes(arg))) throw Error('用法 npm run doctor -- [--production] [--json]')
  const result = doctor(args.includes('--production'))
  console.log(JSON.stringify(result, null, process.argv.includes('--json') ? undefined : 2))
  if (!result.ok) process.exitCode = 2
} catch (error) {
  const message = error instanceof SyntaxError ? '配置文件不是有效 JSON' : error.message
  console.log(JSON.stringify({ ok: false, error: message }))
  process.exitCode = 1
}
