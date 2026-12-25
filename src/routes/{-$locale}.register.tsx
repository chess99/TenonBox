import { createFileRoute } from '@tanstack/react-router'
import { Auth } from '../ui/Account.tsx'
import { pageLoader, routeHead } from '../ssr.ts'

export const Route = createFileRoute('/{-$locale}/register')({
  loader: pageLoader,
  head: ({ loaderData }) => routeHead(loaderData),
  component: Auth,
})
