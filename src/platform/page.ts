import { choices } from './acquisition.ts'
import { check, cookieValue, type Settings } from './model.ts'
import { jsonLd, pageInfo, publicCollections, publicPageData } from './seo.ts'
import { pageState } from './session-state.ts'
import type { RelationalDb } from './storage.ts'

// SSR and in-app navigation share the same projection. Only the pathname enters SEO metadata.
export async function loadPage(
  store: RelationalDb,
  env: Settings,
  request: Request,
  pathname: string,
  section = '',
  offset = 0,
) {
  check(
    pathname.length <= 4096 &&
      pathname.startsWith('/') &&
      !pathname.startsWith('//') &&
      !/[\\?#\u0000-\u001f\u007f]/.test(pathname),
    '无效页面路径',
  )
  check(!request.headers.has('authorization'), '需要浏览器会话', 403)
  const url = new URL(request.url)
  url.pathname = pathname
  url.search = ''
  async function personal() {
    const info = await pageInfo(url, store, env)
    const headers = new Headers(request.headers)
    headers.set('x-tenon-language', info.zh ? 'zh' : 'en')
    const session = new Request(url, { headers, signal: request.signal })
    const state = await pageState(
      store,
      env,
      session,
      info.available ? info.route : '/help',
      info.route === '/admin' ? section.slice(0, 100) : '',
      Number.isInteger(offset) && Math.abs(offset) <= 840 ? offset : 0,
    )
    return { info, state, ...(await publicCollections(info, store)) }
  }
  const signed =
    cookieValue(request, 'better-auth.session_token') || cookieValue(request, '__Secure-better-auth.session_token')
  const { state, info, ...lists } = await (signed ? personal() : publicPageData(url, store, env))
  return {
    ...state,
    page: { ...lists, info, schema: jsonLd(info), choices: info.route === '/privacy' ? choices(request) : undefined },
  }
}

export function pageCache(request: Request, response: Headers, publicPage: boolean) {
  const url = new URL(request.url)
  const shared =
    publicPage &&
    request.method === 'GET' &&
    !url.search &&
    !request.headers.has('cookie') &&
    !request.headers.has('authorization') &&
    !request.headers.has('referer') &&
    !response.has('set-cookie')
  if (shared) {
    response.append('vary', 'Cookie, Authorization, Referer, Sec-GPC')
    response.set('cache-control', 'public, max-age=0, s-maxage=60, must-revalidate')
  } else response.set('cache-control', 'private, no-store')
}
