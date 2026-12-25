import { redirect } from '@tanstack/react-router'
import { createIsomorphicFn } from '@tanstack/react-start'
import { getRequest } from '@tanstack/react-start/server'
import { authSearch } from './auth-return.ts'
import { localized } from './locale.ts'
import type { loadPage } from './platform/page.ts'
import { runtime } from './platform/runtime.server.ts'
import { visible } from './ui/routes.ts'
import type { State } from './ui/common.tsx'

type Input = { pathname: string; section: string; signal: AbortSignal }
type Page = Awaited<ReturnType<typeof loadPage>>

const loadRoute = createIsomorphicFn()
  .server(async ({ pathname, section }: Input) => {
    const { loadPage } = await import('./platform/page.ts')
    const request = getRequest()
    const { store, settings } = await runtime(request)
    return loadPage(store, settings, request, pathname, section)
  })
  .client(async ({ pathname, section, signal }: Input): Promise<Page> => {
    const search = new URLSearchParams({ page: pathname })
    if (section) search.set('section', section)
    if (/\/admin\/?$/.test(pathname)) search.set('offset', String(new Date().getTimezoneOffset()))
    const res = await fetch('/api/session?' + search, { signal, cache: 'no-store' })
    if (!res.ok) throw Error('Unable to load page (' + res.status + ')')
    return res.json()
  })

type PageContext = {
  location: { publicHref: string }
  params: { locale?: string; _splat?: string }
  abortController: AbortController
}

export async function pageLoader({ location, params, abortController }: PageContext) {
  const url = new URL(location.publicHref, 'http://localhost')
  const section = /\/admin\/?$/.test(url.pathname) ? (url.searchParams.get('section') ?? '') : ''
  const { page, ...state } = await loadRoute({ pathname: url.pathname, section, signal: abortController.signal })
  const { info } = page
  const missing =
    (params.locale !== undefined && params.locale !== 'zh') ||
    !info.available ||
    !visible(info.route) ||
    (info.route.startsWith('/blog/') && !info.article)
  return { ...page, state: state as unknown as State, missing }
}

export async function requireAccount(context: PageContext) {
  const accountPage = await pageLoader(context)
  const { missing, state, info } = accountPage
  if (!missing && !state.user) {
    const search = new URL(context.location.publicHref, 'http://localhost').search
    throw redirect({
      to: localized('/login', info.zh),
      search: authSearch(info.route, search),
      replace: true,
      headers: { 'cache-control': 'private, no-store' },
    })
  }
  if (info.route === '/admin' && !state.admin && !state.permissions?.length) accountPage.missing = true
  return { accountPage }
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
    links: [
      { rel: 'canonical', href: info.canonical },
      ...info.alternates.map(({ lang, href }) => ({ rel: 'alternate', hrefLang: lang, href })),
    ],
  }
}
