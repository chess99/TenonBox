import { createFileRoute } from '@tanstack/react-router'
import { Rewards } from '../ui/Rewards.tsx'
import { requireAccount, routeHead } from '../ssr.ts'

export const Route = createFileRoute('/{-$locale}/rewards')({
  beforeLoad: requireAccount,
  loader: ({ context }) => context.accountPage,
  head: ({ loaderData }) => routeHead(loaderData),
  component: Rewards,
})
