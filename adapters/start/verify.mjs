import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { chromium } from '@playwright/test'
import { verify, withSandbox } from '../shared/verify.mjs'
import { checkBundle } from '../../scripts/check-bundle.mjs'

const command = () => ['serve.mjs']
const product = JSON.parse(readFileSync('../../src/product.json', 'utf8'))
const enabled = key => product.features.includes(key)
const slug = '制作海报'
const article = '/blog/' + encodeURIComponent(slug)
const plans = [['Spark', '$9'], ['Studio', '$19'], ['Studio', '$190']]
const pages = ['/', '/docs', '/help', '/changelog', '/privacy', '/terms']
if (enabled('content')) pages.push('/blog', article, '/cases')
if (enabled('billing')) pages.push('/pricing')
if (enabled('showcase')) pages.push('/showcase')

async function publish(url) {
  const post = (path, data, cookie = '') => fetch(url + '/api/' + path, {
    method: 'POST', body: JSON.stringify(data),
    headers: { origin: url, cookie, 'content-type': 'application/json', 'idempotency-key': randomUUID() },
  })
  const admin = await post('auth/register', { name: '编辑', email: 'editor@example.org', password: randomUUID() })
  assert.equal(admin.status, 200)
  const cookie = admin.headers.get('set-cookie').split(';')[0]
  async function action(name, data) {
    const result = await post('actions/' + name, data, cookie)
    assert.equal(result.status, 200, name)
    return result.json()
  }
  if (enabled('content')) await action('post.publish', {
    slug, title: slug, category: '设计', body: '## 版画入门\n\n一张有 **层次** 的作品',
  })
  if (enabled('showcase')) {
    const project = { title: '版画作品集', body: '第一期作品', url: 'https://example.org/' }
    for (let i = 1; i <= 13; i++) {
      const { id, orderId } = await action('submission.create', { ...project, title: project.title + ' ' + i })
      await action('billing.pay', { orderId })
      await action('submission.review', { id, approve: true })
    }
    await action('submission.create', { ...project, title: '尚未公开的投稿' })
  }
}

async function checkHtml(url, scripts) {
  for (const path of [...pages, '/admin', '/studio', '/missing-page']) {
    const response = await fetch(url + path)
    const missing = path === '/missing-page' || (path === '/studio' && !enabled('ai'))
    assert.equal(response.status, missing ? 404 : 200, path)
    const html = await response.text()
    if (['/blog', '/pricing', '/docs', '/admin', '/studio'].includes(path)) scripts(path, html)
    if (!pages.includes(path)) {
      assert.match(html, /name="robots" content="noindex,nofollow"/)
      continue
    }
    const route = path === '/' ? product.home : path
    if (['/docs', '/pricing', '/privacy'].includes(route)) {
      assert(Buffer.byteLength(html) < 100 * 1024, path)
      assert.doesNotMatch(html, /版画作品集|第一期作品/)
    }
    const canonical = url + (route === product.home ? '/' : route)
    assert(html.includes('<link rel="canonical" href="' + canonical + '"'), path)
    assert(html.includes('property="og:url" content="' + canonical + '"'), path)
    assert.match(html, /<meta name="twitter:card" content="summary_large_image"/)
    assert.match(html, /<meta name="robots" content="index,follow"/)
    const schema = JSON.parse(html.match(/<script type="application\/ld\+json">(.+?)<\/script>/s)?.[1] ?? 'null')
    assert.equal(schema?.url, canonical, path)
    assert.equal(schema['@type'], path === article ? 'Article' : 'WebPage')
    const body = html.slice(html.indexOf('<body')).replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, '')
    assert.match(body, /<h1\b[^>]*>[^<]+<\/h1>/, path)
    assert.doesNotMatch(body, /class="[^"]*\bspin\b|aria-label="Loading"|<noscript>|<!--\$\?-->/, path)
    if (route === '/blog') assert.match(body, /<h2>制作海报<\/h2>/)
    if (route === article) {
      assert.equal(schema.headline, slug)
      assert.match(body, /<h1>制作海报<\/h1>.*<article>.*<h2>版画入门<\/h2>.*<strong>层次<\/strong>.*<\/article>/s)
    }
    if (route === '/pricing') {
      const cards = [...body.matchAll(/<h2>([^<]+)<\/h2>\s*<div><strong>([^<]+)<\/strong>/g)]
      assert.deepEqual(cards.map(([, name, price]) => [name, price]), plans, path)
    }
    if (route === '/help') assert.match(body, /<h3>如何验证邮箱？<\/h3>/)
    if (route === '/showcase') {
      assert.match(body, /版画作品集 13/)
      assert.match(body, /第一期作品/)
      assert.equal(body.match(/版画作品集 /g)?.length, 12)
      assert.doesNotMatch(body, /版画作品集 1(?!\d)/)
      assert.doesNotMatch(html, /尚未公开的投稿|editor@example.org/)
    }
  }
  if (enabled('content')) {
    const missing = await fetch(url + '/blog/missing')
    assert.equal(missing.status, 404)
    assert.match(await missing.text(), /<h1>找不到页面<\/h1>/)
    assert((await (await fetch(url + '/sitemap.xml')).text()).includes(article))
  }
}

async function checkBrowser(url) {
  const channel = process.env.PLAYWRIGHT_CHANNEL || (existsSync(chromium.executablePath()) ? undefined : 'chrome')
  const browser = await chromium.launch({ channel })
  try {
    const page = await browser.newPage({ javaScriptEnabled: false })
    for (const width of [1440, 375]) {
      await page.setViewportSize({ width, height: 900 })
      for (const path of pages) {
        await page.goto(url + path)
        assert(await page.locator('h1').first().isVisible(), path)
        assert.equal(await page.locator('.spin').count(), 0, path)
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), width + ' ' + path)
        if (path === article) {
          assert(await page.getByRole('heading', { name: '版画入门' }).isVisible())
          assert.equal(await page.locator('article strong').innerText(), '层次')
        }
        if (path === '/blog') assert(await page.getByRole('link', { name: /制作海报/ }).isVisible())
        if (path === '/pricing') {
          const cards = page.locator('.pricing section')
          assert.equal(await cards.count(), plans.length)
          for (const [i, [name, price]] of plans.entries()) {
            assert(await cards.nth(i).getByRole('heading', { name, exact: true }).isVisible())
            assert(await cards.nth(i).getByText(price, { exact: true }).isVisible())
          }
        }
        if (path === '/help') assert(await page.getByText('如何验证邮箱？', { exact: true }).isVisible())
      }
    }
    await page.close()
    const client = await browser.newPage()
    const errors = []
    client.on('pageerror', error => errors.push(error.message))
    client.on('console', msg => {
      if (msg.type() === 'error' || /hydration|did not match/i.test(msg.text())) errors.push(msg.text())
    })
    await client.addInitScript(() => {
      localStorage.setItem('locale', 'en')
      localStorage.setItem('theme', 'dark')
    })
    for (const path of pages) {
      const loaded = new Set()
      const record = request => {
        if (request.resourceType() === 'script') loaded.add(new URL(request.url()).pathname)
      }
      client.on('request', record)
      await client.goto(url + path, { waitUntil: 'networkidle' })
      client.off('request', record)
      assert.equal(await client.locator('html').getAttribute('lang'), 'en')
      assert.equal(await client.locator('html').getAttribute('data-theme'), 'dark')
      const route = path === '/' ? product.home : path
      for (const file of loaded) {
        assert.doesNotMatch(file, /\/(Admin|Chat|Billing)-/)
        if (route !== '/') assert.doesNotMatch(file, /\/Creator-/)
        if (route !== '/pricing') assert.doesNotMatch(file, /\/[Pp]ricing-/)
        if (!['/blog', article, '/cases'].includes(route)) assert.doesNotMatch(file, /\/(Journal|blog\.[^/]+|cases)-/, path + ' ' + file)
        if (route !== article) assert.doesNotMatch(file, /\/react-markdown-/)
      }
      if (route === '/showcase') {
        for (const width of [1440, 375]) {
          await client.setViewportSize({ width, height: 900 })
          if (width === 375) {
            await client.getByTitle('简体中文').click()
            await client.getByTitle('切换主题').click()
          }
          const search = client.getByRole('searchbox')
          const cards = client.locator('article')
          await client.getByRole('button', { name: width === 375 ? '下一页' : 'Next', exact: true }).click()
          await cards.getByRole('link', { name: '版画作品集 1', exact: true }).waitFor()
          assert.equal(await cards.count(), 1)
          await search.fill('作品集 13')
          await cards.getByRole('link', { name: '版画作品集 13', exact: true }).waitFor()
          assert.equal(await cards.count(), 1)
          await search.fill('')
          await cards.nth(11).waitFor()
          assert(await client.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
        }
      }
    }
    assert.deepEqual(errors, [])
    console.log(pages.length + ' 个公开页面通过 SSR、无脚本桌面及手机布局、英文深色水合与脚本请求检查')
  } finally {
    await browser.close()
  }
}

const scripts = checkBundle('Start', 'dist/client')
if (existsSync('../../dist/client/index.html')) checkBundle('Vite', '../../dist/client')
await verify('TanStack Start', command)
// 独立空库保证首位账户能发布文章，且不改变 HTTP 验收中的账户与套餐。
await withSandbox('SSR', command, async url => {
  if (enabled('content') || enabled('showcase')) await publish(url)
  await checkHtml(url, scripts)
  await checkBrowser(url)
})
