import { enabled, landingCopy, product, type Feature } from '../product'
import { useEffect } from 'react'
import type { ArticleData, State } from './common'

const sections: Record<string, Feature> = {
  '/': 'ai', // @only ai
  '/create': 'ai', // @only ai
  '/chat': 'ai', // @only ai
  '/studio': 'ai', // @only ai
  '/billing': 'billing', // @only billing
  '/pricing': 'billing', // @only billing
  '/showcase': 'showcase', // @only showcase
  '/rewards': 'affiliate', // @only affiliate
  '/support': 'support', // @only support
  '/keys': 'agents', // @only agents
  '/api-explorer': 'agents', // @only agents
  '/cases': 'content', // @only content
  '/blog': 'content', // @only content
}
export function visible(path: string) {
  const feature = sections[path.startsWith('/blog/') ? '/blog' : path]
  return !feature || enabled(feature)
}

export const auth = ['/register', '/login', '/forgot', '/reset', '/verify']
export const profile = [
  '/settings', '/inbox',
  '/keys', // @only agents
  '/rewards', // @only affiliate
  '/support', // @only support
]
export const restricted = [
  ...profile, '/admin',
  '/studio', // @only ai
  '/billing', // @only billing
]

export function interactivePath(path: string) {
  return visible(path) && (auth.includes(path) || restricted.includes(path) ||
    path === '/create' || // @only ai
    path === '/chat' || // @only ai
    path === '/api-explorer' || // @only agents
    false)
}

const publicTitles: Record<string, [string, string]> = {
  '/': ['AI 创作台', 'AI Studio'], // @only ai
  '/blog': ['博客', 'Blog'], // @only content
  '/showcase': ['发现', 'Explore'], // @only showcase
  '/pricing': ['定价', 'Pricing'], // @only billing
  '/welcome': landingCopy().title,
  '/docs':
    product.preset === 'api'
      ? ['API 控制台', 'API console']
      : product.preset === 'minimal'
        ? ['账户中心', 'Account']
        : ['帮助中心', 'Help center'],
  '/help': ['帮助中心', 'Help center'],
  '/api-explorer': ['API 控制台', 'API console'], // @only agents
  '/changelog': ['更新日志', 'Changelog'],
  '/privacy': ['隐私条款', 'Privacy'],
  '/terms': ['服务约定', 'Terms of service'],
  '/cases': ['应用案例', 'Use cases'], // @only content
}
export function useMetadata(state: State | undefined, path: string, en: boolean, article?: ArticleData) {
  useEffect(() => {
    if (!state) return
    const brand = [product.brand, en ? '' : product.brandZh].filter(Boolean).join(' ')
    const pageTitle =
      article?.title || publicTitles[path]?.[Number(en)] || document.querySelector('h1')?.textContent
    document.title = pageTitle ? pageTitle + ' · ' + brand : brand
    const canonical = new URL(path === '/' || path === product.home ? '/' : path, location.origin).href
    const description =
      article?.body.slice(0, 150) ||
      (path === '/welcome' ? landingCopy().summary[Number(en)] : path === '/'
        ? en
          ? 'Make posters, write copy and create music and video.'
          : '在线制作海报、文案、音乐和视频，管理并下载创意作品。'
        : document.querySelector('.page p')?.textContent?.slice(0, 150)) ||
      document.title
    const tags: Record<string, string> = {
      description,
      robots: visible(path) && (article || publicTitles[path]) ? 'index,follow' : 'noindex,nofollow',
      'og:title': document.title,
      'og:description': description,
      'og:url': canonical,
      'og:type': article ? 'article' : 'website',
      'og:image': location.origin + '/social.svg',
      'og:site_name': brand,
      'twitter:card': 'summary_large_image',
    }
    for (const [key, content] of Object.entries(tags)) {
      const attr = key.startsWith('og:') ? 'property' : 'name'
      const tag =
        document.querySelector<HTMLMetaElement>('meta[' + attr + '="' + key + '"]') ||
        document.createElement('meta')
      tag.setAttribute(attr, key)
      tag.content = content
      if (!tag.isConnected) document.head.append(tag)
    }
    const link = document.querySelector<HTMLLinkElement>('link[rel="canonical"]') || document.createElement('link')
    link.rel = 'canonical'
    link.href = canonical
    if (!link.isConnected) document.head.append(link)
    const schema = document.getElementById('schema') || document.createElement('script')
    schema.id = 'schema'
    schema.setAttribute('type', 'application/ld+json')
    schema.textContent = JSON.stringify({
      '@context': 'https://schema.org',
      '@type': article ? 'Article' : 'WebPage',
      url: canonical,
      name: document.title,
      description,
      ...(article && { headline: article.title, datePublished: new Date(article.createdAt).toISOString() }),
    })
    if (!schema.isConnected) document.head.append(schema)
  }, [state, path, en, article])
}
