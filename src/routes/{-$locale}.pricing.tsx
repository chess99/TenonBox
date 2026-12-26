import { createFileRoute } from '@tanstack/react-router'
import { Pricing } from '../site/Pricing.tsx'
import { pageLoader, routeHead } from '../ssr.ts'

export const Route = createFileRoute('/{-$locale}/pricing')({
  loader: pageLoader,
  head: ({ loaderData }) => routeHead(loaderData),
  component: Pricing,
})
