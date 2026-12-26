import { createFileRoute } from '@tanstack/react-router'
import { Home } from '../site/Home.tsx'
import { pageLoader, routeHead } from '../ssr.ts'

export const Route = createFileRoute('/{-$locale}/')({
  loader: pageLoader,
  head: ({loaderData}) => routeHead(loaderData),
  component: Home,
})
