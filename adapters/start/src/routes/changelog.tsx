import { createFileRoute } from '@tanstack/react-router'
import { Info } from '../../../../src/ui/Help.tsx'
import { pageLoader, routeHead } from '../ssr.ts'

export const Route = createFileRoute('/changelog')({
  loader: pageLoader,
  head: ({ loaderData }) => routeHead(loaderData),
  component: Info,
})
