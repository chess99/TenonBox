import type { D1Database } from '@cloudflare/workers-types'

// 每次测试独享本地 workerd。不读取应用的 Wrangler 配置、开发注册表或远程绑定。
export async function localD1() {
  const {Miniflare, convertV4MiniflareOptions} = await import('miniflare')
  const runtime = new Miniflare(convertV4MiniflareOptions({
    script: 'export default {}', modules: true, host: '127.0.0.1', cf: false,
    compatibilityDate: '2026-01-01', d1Databases: {DB:'isolated'},
  }))
  try {
    const DB: D1Database = await runtime.getD1Database('DB')
    return { env: { DB }, dispose: () => runtime.dispose() }
  } catch (error) {
    await runtime.dispose()
    throw error
  }
}
