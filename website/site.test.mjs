import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir, stat } from 'node:fs/promises'

const base = 'https://tenonbox.cearl.cc/'
const dist = new URL('./dist/', import.meta.url)
const files = await readdir(dist, { recursive: true })
const entries = new Set(files.map(path => path.replaceAll('\\','/')))
const text = file => readFile(new URL(file,dist),'utf8')
const pages = ['', 'guide/', 'en/', 'en/guide/']
const snapshots = new Map(await Promise.all(pages.map(async path => [path, await text(path+'index.html')])))

test('站点地图只列出四个正式网址，每页都可无脚本读取，语言互链与首页一致', async () => {
  assert.ok((await text('robots.txt')).split('\n').includes('Sitemap: '+base+'sitemap.xml'))
  const map = await text('sitemap.xml')
  const urls = [...map.matchAll(/<loc>([^<]+)<\/loc>/g)].map(match => match[1])
  assert.deepEqual(urls.sort(),pages.map(path=>base+path).sort())
  const overview = await text('llms.txt')
  for (const [path,html] of snapshots) {
    const guide = path.endsWith('guide/')
    const locale = path.startsWith('en/') ? 'en' : 'zh-CN'
    const langPath = guide ? 'guide/' : ''
    assert.ok(overview.includes(base+path))
    assert.ok(html.includes('<html lang="'+locale+'">'))
    assert.ok(html.includes('rel="canonical" href="'+base+path+'"'))
    for (const lang of ['en','zh-CN','x-default']) {
      assert.ok(html.includes('hreflang="'+lang+'" href="'+base+(lang==='en'?'en/':'')+langPath+'"'))
    }
    const meta = JSON.parse(html.match(/<script type="application\/ld\+json">(.+?)<\/script>/)[1])
    assert.equal(meta.url,base+path)
    assert.ok(html.includes('property="og:url" content="'+base+path+'"'))
    assert.ok(html.includes('property="og:image" content="'+base+'assets/social.png"'))
    assert.equal(meta.inLanguage,locale)
    assert.equal((html.match(/<h1>/g)??[]).length,1)
    assert.match(html,/git clone https:\/\/github.com\/chess99\/TenonBox.git my-saas/)
    assert.match(html,/npm ci/)
    assert.match(html,/npm run dev/)
    assert.doesNotMatch(html,/undefined|\[object Object\]|localhost:|\.dev\.vars/)
    if (!guide) {
      assert.equal((html.match(/data-screen="/g)??[]).length,4)
      assert.equal((html.match(/<details>/g)??[]).length,5)
    }
  }
})

test('从官网根目录访问时每个内部页面、资源、锚点和源码地址都有效', async () => {
  for (const [path,html] of snapshots) {
    for (const [,target] of html.matchAll(/(?:src|href)="([^"]+)"/g)) {
      const url = new URL(target,base+path)
      if (url.href.startsWith('https://github.com/chess99/TenonBox/')) {
        const file = url.pathname.split(/\/(?:tree|blob)\/main\//)[1]
        if (file) {
          await stat(new URL('../'+file,import.meta.url))
        }
      }
      if (!url.href.startsWith(base)) {
        assert.ok(url.href.startsWith('https://github.com/chess99/TenonBox') ||
          ['https://cearl.cc/','https://cearl.cc/privacy/','https://cearl.cc/privacy/#en','http://127.0.0.1:5173/','http://127.0.0.1:5173/zh/'].includes(url.href),target)
        continue
      }
      const key = url.pathname.slice(new URL(base).pathname.length)
      assert.ok(entries.has(key+(url.pathname.endsWith('/')?'index.html':'')),url.href)
      if (url.hash) assert.ok(snapshots.get(key)?.includes('id="'+url.hash.slice(1)+'"'),url.href)
    }
  }
  for(const [,asset] of (await text('assets/site.css')).matchAll(/url\(([^)]+)\)/g))
    assert.ok(entries.has('assets/'+asset),asset)
})

test('发布包不携带应用、配置、测试文件和第三方跟踪代码', async () => {
  for(const file of entries) {
    if (['assets','guide','en','en/guide'].includes(file) || pages.some(path=>file===path+'index.html')) continue
    assert.match(file,/^(robots\.txt|sitemap\.xml|llms\.txt|assets\/(?:site\.(?:css|js)|[a-z-]+\.svg|social\.png|Manrope-OFL\.txt|manrope-latin\.woff2|(?:home|pricing|admin|account)-(?:en|zh)\.webp))$/)
  }
  const js = await text('assets/site.js')
  assert.doesNotMatch(js,/metrics\/site\.js|googletagmanager|hm\.baidu|\.readText\(/)
})
