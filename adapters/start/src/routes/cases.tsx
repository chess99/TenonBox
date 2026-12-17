import { createFileRoute } from '@tanstack/react-router'
import { UseCases } from '../../../../src/ui/Journal.tsx'
import { pageLoader, routeHead } from '../ssr.ts'

export const Route = createFileRoute('/cases')({
  loader: pageLoader,
  head: ({ loaderData }) => routeHead(loaderData),
  component: UseCases,
})
