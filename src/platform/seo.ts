import { isChinese, localized, unprefixed } from '../locale.ts'
import { access } from './db/repo.ts'
import { enabled, landingCopy, product } from '../product.ts'
import { article as findPost, search } from './db/search.ts' // @only content
import { showcase as searchShowcase } from './db/search.ts' // @only showcase
import { read, reconcile } from './db/select.ts'
import { accountMail } from './account-mail.ts'
import { requestSettings, settingsEnabled } from './settings.ts'
import { view, type DomainState } from '../domain/index.ts'
import { publicProviders, visible } from './features.ts'
import { check, context, oauthNames, sandbox, type Settings } from './model.ts'
import type { RelationalDb } from './storage.ts'

const escape = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
const titles = new Map([
  ['/welcome', '首页'], ['/changelog', '更新日志'], ['/privacy', '隐私政策'], ['/terms', '服务条款'],
  ['/help', '帮助中心'], ['/cases', '使用案例'],
  ['/', 'AI 创作台'], ['/pricing', '定价'], ['/showcase', '发现'], ['/blog', '博客'],
  ['/docs', product.preset === 'minimal' ? '账户中心' : product.preset === 'api' ? 'API' : '使用文档'],
])

type Post = Omit<DomainState['posts'][number], 'userId'>
type Summary = Omit<Post, 'body'> & { excerpt: string }
type PostsPage = { total: number; items: Summary[]; categories: string[] }
type ShowcaseItem = Pick<DomainState['submissions'][number], 'id' | 'title' | 'url' | 'body' | 'cover' | 'createdAt'>
type Article = Post & { related: Summary[] }

export async function pageInfo(url: URL, store: RelationalDb, env: Settings) {
  check(store.mode === (sandbox(env) ? 'sandbox' : 'production'), '数据库环境不匹配', 503)
  const zh = isChinese(url.pathname)
  const path = unprefixed(url.pathname)
  const route = path === '/' ? product.home : path.replace(/\/$/, '')
  async function findArticle(): Promise<Article | undefined> {
    // @module content
    if (enabled('content') && route.startsWith('/blog/')) {
      let slug: string
      try { slug = decodeURIComponent(route.slice(6)) } catch { return }
      if (!slug || slug.length > 120) return
      return await access(store, repo => findPost(repo, slug), { global: true }) as Article | undefined
    }
    // @end
    return undefined
  }
  const article = await findArticle()
  const english = new Map([['/', 'AI Studio'], ['/welcome', 'Home'], ['/changelog', 'Changelog'], ['/privacy', 'Privacy'], ['/terms', 'Terms of service'], ['/help', 'Help center'], ['/cases', 'Use cases'], ['/pricing', 'Pricing'], ['/showcase', 'Explore'], ['/blog', 'Blog'], ['/docs', product.preset === 'minimal' ? 'Account center' : product.preset === 'api' ? 'API console' : 'Documentation']])
  const title = article?.title || (route === '/welcome' ? landingCopy().title[zh ? 0 : 1] : (zh ? titles : english).get(route))
  const publicPage = !!title && (route !== '/pricing' || enabled('billing')) &&
    (!['/blog', '/cases'].includes(route) || enabled('content')) && (route !== '/showcase' || enabled('showcase'))
  const brand = [product.brand, zh ? product.brandZh : ''].filter(Boolean).join(' ')
  const heading = publicPage ? title + ' · ' + brand : brand
  const description = article?.body.slice(0, 150) || (route === '/welcome' ? landingCopy().summary[zh ? 0 : 1] : route === '/' && enabled('ai')
    ? zh ? '在线制作海报、文案、音乐和视频，管理并下载创意作品。' : 'Make posters, write copy, and create music and videos.' : brand + (title ? ' ' + title : ''))
  const origin = env.APP_URL ? new URL(env.APP_URL).origin : url.origin
  const canonicalPath = route === product.home ? '/' : route
  const canonical = origin + localized(canonicalPath, zh)
  const alternates = publicPage ? [{lang:'en', href:origin + canonicalPath}, {lang:'zh-CN', href:origin + localized(canonicalPath, true)}, {lang:'x-default', href:origin + canonicalPath}] : []
  return { route, article, origin, heading, description, canonical, publicPage, alternates, zh }
}

export function jsonLd(info: Awaited<ReturnType<typeof pageInfo>>) {
  const { article, canonical, heading, description } = info
  return {
    '@context': 'https://schema.org',
    '@type': article ? 'Article' : 'WebPage',
    url: canonical, name: heading, description,
    ...(article && { headline: article.title, datePublished: new Date(article.createdAt).toISOString() }),
  }
}

export async function publicPageData(url: URL, store: RelationalDb, env: Settings) {
  const info = await pageInfo(url, store, env)
  if (info.route === '/pricing' && enabled('billing')) await reconcile(store, true) // @only billing
  const records = await read(store, async q => {
    await q.publicView(info.route)
    if (settingsEnabled(env)) await q.credentials()
  }, { workspaces: [] })
  const effectiveEnv = await requestSettings(store, env, records)
  const domain = visible(records.domain)
  const state = {
    user: null, permissions: [], agents: [], sandbox: sandbox(effectiveEnv), oauth: oauthNames(effectiveEnv), accountMail: accountMail(effectiveEnv).mode,
    providers: publicProviders(domain, effectiveEnv),
    data: view(domain, context(records, effectiveEnv, null)),
  }
  let posts: PostsPage | undefined
  // @module content
  if (enabled('content') && info.route === '/blog') {
    posts = await access(store, repo => search(repo, 'post.list', { limit: 10, offset: 0 }), { global: true }) as PostsPage
  }
  // @end
  let showcase: { total: number; items: ShowcaseItem[] } | undefined
  // @module showcase
  if (enabled('showcase') && info.route === '/showcase') {
    showcase = await access(store, repo => searchShowcase(repo, { limit: 12, offset: 0 }), { global: true })
  }
  // @end
  return { info, state, posts, showcase }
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
