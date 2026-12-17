import { spawn } from 'node:child_process'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { createServer } from 'node:net'
import { setTimeout as delay } from 'node:timers/promises'

export async function withSandbox(name, command, inspect) {
  const listener = createServer().listen(0, '127.0.0.1')
  await once(listener, 'listening')
  const port = String(listener.address().port)
  await new Promise(resolve => listener.close(resolve))
  const url = 'http://127.0.0.1:' + port
  const env = { ...process.env, NEXT_TELEMETRY_DISABLED: '1', TENON_SANDBOX: 'true', DATABASE_URL: '',
    TENON_DATA_DIR: resolve('.data', 'verify-' + randomUUID()), APP_URL: url, PORT: port, HOST: '127.0.0.1' }
  const child = spawn(process.execPath, command(port),
    { env, stdio: 'inherit', windowsHide: true })
  try {
    let ready = false
    for (let i = 0; i < 100; i++) {
      assert.equal(child.exitCode, null, name + ' 提前退出')
      try {
        const state = await fetch(url + '/api/state', { signal: AbortSignal.timeout(1000) })
        ready = state.ok && (await state.json()).sandbox === true
      } catch {}
      if (ready) break
      await delay(200)
    }
    assert.ok(ready, name + ' 本机沙盒未就绪 ' + url)
    await inspect(url, env)
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      const stopped = once(child, 'exit')
      child.kill()
      await stopped
    }
  }
}

export function verify(name, command) {
  return withSandbox(name, command, async (url, env) => {
    // 生成项目不分发发行仓库的黑箱验收脚本。
    if (existsSync('../../.tenonbox.json')) {
      const state = await (await fetch(url + '/api/state')).json()
      assert.equal(state.sandbox, true)
      assert.equal(state.user, null)
      const schema = await (await fetch(url + '/api/openapi.json')).json()
      assert.ok(schema.paths['/api/actions/workspace.read'])
      assert((await (await fetch(url + '/sitemap.xml')).text()).includes(url + '/privacy'))
      assert((await (await fetch(url + '/settings')).text()).includes('noindex'))
      for (const asset of ['/robots.txt', '/tenon.svg', '/social.svg']) assert((await fetch(url + asset)).ok)
      console.log(name + ' · 沙盒、接口、站点地图、私有页面和静态资源通过')
      return
    }
    const suite = spawn(process.execPath, ['--test', '../../tests/acceptance.mjs'], {
      env: { ...env, TENON_TEST_URL: url }, stdio: 'inherit', windowsHide: true,
    })
    assert.equal((await once(suite, 'exit'))[0], 0)
    const { items } = await (await fetch(url + '/api/posts')).json()
    assert(!('body' in items[0]))
    const article = await (await fetch(url + '/api/posts/' + encodeURIComponent(items[0].slug))).json()
    const page = url + '/blog/' + encodeURIComponent(article.slug)
    const html = await (await fetch(page)).text()
    assert(html.includes('<title>' + article.title))
    assert(html.includes('<link rel="canonical" href="' + page + '"'))
    assert(html.includes(name === 'Next.js' ? '<noscript><article>' : '<article>'))
    assert(html.includes('property="og:type" content="article"'))
    assert(html.includes(article.body))
    assert((await (await fetch(url + '/sitemap.xml')).text()).includes(page))
    for (const asset of ['/robots.txt', '/tenon.svg', '/social.svg']) assert((await fetch(url + asset)).ok)
    const account = await (await fetch(url + '/settings')).text()
    assert(account.includes('noindex'))
    console.log(name + ' · 文章预渲染、站点地图、私有页面和静态资源通过')
  })
}
