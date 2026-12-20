import { createFileRoute } from '@tanstack/react-router'
import { Info } from '../ui/Help.tsx'
import { pageLoader, routeHead } from '../ssr.ts'

export const Route = createFileRoute('/terms')({
  loader: pageLoader,
  head: ({ loaderData }) => routeHead(loaderData),
  component: Info,
})
