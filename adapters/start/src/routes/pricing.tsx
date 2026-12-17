import { createFileRoute } from '@tanstack/react-router'
import { Pricing } from '../../../../src/ui/Pricing.tsx'
import { pageLoader, routeHead } from '../ssr.ts'

export const Route = createFileRoute('/pricing')({
  loader: pageLoader,
  head: ({ loaderData }) => routeHead(loaderData),
  component: Pricing,
})
