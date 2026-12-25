import { createFileRoute, lazyRouteComponent } from '@tanstack/react-router'
import { uiModules } from '../ui/routes'
import { MissingPage } from '../ui/Content'
import { pageLoader, routeHead } from '../ssr.ts'

const Docs = lazyRouteComponent(() => import('../ui/MarkdownDocument'), 'MarkdownDocument')
const Launch = lazyRouteComponent(() => import('../ui/Launch'), 'Launch')

function home(path: string) {
  if (path === '/welcome') return Launch
  if (path === '/docs') return Docs
  return uiModules.find(module => module.home?.path === path)?.home?.component
}

export const Route = createFileRoute('/{-$locale}/')({
  loader: async context => {
    const page = await pageLoader(context)
    if (!page.missing) await home(page.info.route)?.preload?.()
    return page
  },
  head: ({ loaderData }) => routeHead(loaderData),
  component: HomePage,
})

function HomePage() {
  const { info } = Route.useLoaderData()
  const Component = home(info.route) ?? MissingPage
  return <Component />
}
