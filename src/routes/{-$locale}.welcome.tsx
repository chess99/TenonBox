import { createFileRoute } from '@tanstack/react-router'
import { Launch } from '../ui/Launch.tsx'
import { pageLoader, routeHead } from '../ssr.ts'

export const Route = createFileRoute('/{-$locale}/welcome')({
  loader: pageLoader,
  head: ({ loaderData }) => routeHead(loaderData),
  component: Launch,
})
