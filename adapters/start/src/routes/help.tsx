import { createFileRoute } from '@tanstack/react-router'
import { Help } from '../../../../src/ui/Help.tsx'
import { pageLoader, routeHead } from '../ssr.ts'

export const Route = createFileRoute('/help')({
  loader: pageLoader,
  head: ({ loaderData }) => routeHead(loaderData),
  component: Help,
})
