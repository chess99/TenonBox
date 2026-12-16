import { enabled, product, type Feature } from '../product'
import { useEffect } from 'react'
import type { State } from './common'

const sections: Record<string, Feature> = {
  '/': 'ai',
  '/chat': 'ai',
  '/studio': 'ai',
  '/billing': 'billing',
  '/pricing': 'billing',
  '/showcase': 'showcase',
  '/rewards': 'affiliate',
  '/support': 'support',
  '/keys': 'agents',
  '/api-explorer': 'agents',
  '/cases': 'content',
  '/blog': 'content',
}
export function visible(path: string) {
  const feature = sections[path.startsWith('/blog/') ? '/blog' : path]
  return !feature || enabled(feature)
}

export function articleOf(state: State, path: string) {
  return state.data.posts.find((p) => '/blog/' + p.slug === path || '/blog/' + encodeURIComponent(p.slug) === path)
}

const publicTitles: Record<string, [string, string]> = {
  '/': ['AI 创作台', 'AI Studio'],
  '/blog': ['博客', 'Blog'],
  '/showcase': ['发现', 'Explore'],
  '/pricing': ['定价', 'Pricing'],
  '/docs':
    product.preset === 'api'
      ? ['API 控制台', 'API console']
      : product.preset === 'minimal'
        ? ['账户中心', 'Account']
        : ['帮助中心', 'Help center'],
  '/help': ['帮助中心', 'Help center'],
  '/api-explorer': ['API 控制台', 'API console'],
  '/changelog': ['更新日志', 'Changelog'],
  '/privacy': ['隐私条款', 'Privacy'],
  '/terms': ['服务约定', 'Terms of service'],
  '/cases': ['应用案例', 'Use cases'],
}
export function useMetadata(state: State | undefined, path: string, en: boolean) {
  useEffect(() => {
    if (!state) return
    const article = articleOf(state, path)
    const brand = [product.brand, en ? '' : product.brandZh].filter(Boolean).join(' ')
    const pageTitle =
      article?.title || publicTitles[path]?.[Number(en)] || document.querySelector('h1')?.textContent
    document.title = pageTitle ? pageTitle + ' · ' + brand : brand
    const canonical = new URL(path === '/' || path === product.home ? '/' : path, location.origin).href
    const description =
      article?.body.slice(0, 150) ||
      (path === '/'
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
  }, [state, path, en])
}
