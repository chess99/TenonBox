import { access } from './db/repo.ts'
import { enabled, product } from '../product.ts'
import { sql } from 'drizzle-orm'
import type { DomainState } from '../domain/index.ts'
import { check, sandbox } from './model.ts'
import { type Settings } from './model.ts'
import type { RelationalDb } from './storage.ts'

const escape = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
const titles = new Map([
  ['/changelog', '更新日志'], ['/privacy', '隐私政策'], ['/terms', '服务条款'],
  ['/help', '帮助中心'], ['/cases', '使用案例'],
  ['/', 'AI 创作台'], ['/pricing', '定价'], ['/showcase', '发现'], ['/blog', '博客'],
  ['/docs', product.preset === 'minimal' ? '账户中心' : product.preset === 'api' ? 'API' : '使用文档'],
])

export async function pageInfo(url: URL, store: RelationalDb, env: Settings) {
  check(store.mode === (sandbox(env) ? 'sandbox' : 'production'), '数据库环境不匹配', 503)
  const route = url.pathname === '/' ? product.home : url.pathname
  async function findArticle(): Promise<DomainState['posts'][number] | undefined> {
    // @module content
    if (enabled('content') && route.startsWith('/blog/')) {
      const slug = decodeURIComponent(route.slice(6))
      return (await access(store, repo => repo.list<DomainState['posts'][number]>('posts', sql`WHERE slug=${slug}`)))[0]
    }
    // @end
    return undefined
  }
  const article = await findArticle()
  const title = article?.title || titles.get(route)
  const publicPage = !!title && (route !== '/pricing' || enabled('billing')) &&
    (!['/blog', '/cases'].includes(route) || enabled('content')) && (route !== '/showcase' || enabled('showcase'))
  const brand = [product.brand, product.brandZh].filter(Boolean).join(' ')
  const heading = publicPage ? title + ' · ' + brand : brand
  const description = article?.body.slice(0, 150) || (route === '/' && enabled('ai')
    ? '在线制作海报、文案、音乐和视频，管理并下载创意作品。' : brand + (title ? ' ' + title : ''))
  const origin = env.APP_URL ? new URL(env.APP_URL).origin : url.origin
  const canonical = origin + (route === product.home ? '/' : route)
  return { article, origin, heading, description, canonical, publicPage }
}

export async function renderPage(template: string, url: URL, store: RelationalDb, env: Settings) {
  const info = await pageInfo(url, store, env)
  const { article, origin, publicPage } = info
  const heading = escape(info.heading)
  const description = escape(info.description)
  const canonical = escape(info.canonical)
  const meta = [
    '<meta name="description" content="' + description + '" />',
    '<meta name="robots" content="' + (publicPage ? 'index,follow' : 'noindex,nofollow') + '" />',
    '<meta property="og:title" content="' + heading + '" />',
    '<meta property="og:description" content="' + description + '" />',
    '<meta property="og:image" content="' + escape(origin) + '/social.svg" />',
    '<meta property="og:type" content="' + (article ? 'article' : 'website') + '" />',
    '<meta property="og:url" content="' + canonical + '" />',
    '<link rel="canonical" href="' + canonical + '" />',
  ].join('\n')
  const body = article ? '<noscript><article><h1>' + escape(article.title) + '</h1><p>' + escape(article.body) + '</p></article></noscript>' : ''
  return template.replace(/<title>[^<]*<\/title>/, () => '<title>' + heading + '</title>')
    .replace(/<meta name="description"[^>]*>/, () => meta).replace('</body>', () => body + '</body>')
}
