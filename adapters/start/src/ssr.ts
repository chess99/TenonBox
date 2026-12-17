import { createServerFn } from '@tanstack/react-start'
import { getRequest } from '@tanstack/react-start/server'
import { interactivePath } from '../../../src/ui/routes.ts'
import { jsonLd, publicPageData } from '../../../src/platform/seo.ts'
import { instance, origin, settings } from '../../shared/server.ts'

export const loadRouteData = createServerFn({ method: 'GET' })
  .validator((path: string) => {
    if (typeof path !== 'string' || path.length > 4096 || !path.startsWith('/')) throw new Error('无效页面路径')
    return path
  })
  .handler(async ({ data }) => {
    const url = new URL(origin(getRequest().headers))
    url.pathname = data
    const page = await publicPageData(url, (await instance()).store, settings)
    return { ...page, schema: jsonLd(page.info) }
  })

export async function pageLoader({ location }: { location: { pathname: string } }) {
  const data = await loadRouteData({ data: location.pathname })
  return { ...data, missing: !data.info.publicPage && !interactivePath(data.info.route) }
}

export type RouteData = Awaited<ReturnType<typeof pageLoader>>

export function routeHead(data?: RouteData) {
  if (!data) return {}
  const { info, schema } = data
  return {
    meta: [
      { title: info.heading },
      { name: 'description', content: info.description },
      { name: 'robots', content: info.publicPage ? 'index,follow' : 'noindex,nofollow' },
      { property: 'og:title', content: info.heading },
      { property: 'og:description', content: info.description },
      { property: 'og:type', content: info.article ? 'article' : 'website' },
      { property: 'og:image', content: info.origin + '/social.svg' },
      { property: 'og:url', content: info.canonical },
      { name: 'twitter:card', content: 'summary_large_image' },
      { 'script:ld+json': schema },
    ],
    links: [{ rel: 'canonical', href: info.canonical }],
  }
}
