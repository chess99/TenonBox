import { createFileRoute } from '@tanstack/react-router'
import { Admin } from '../ui/Admin.tsx'
import { requireAccount, routeHead } from '../ssr.ts'

export const Route = createFileRoute('/{-$locale}/admin')({
  // Only a section change alters this view. Filters and paging belong to the list.
  loaderDeps: ({ search }: { search: { section?: string } }) => ({ section: search.section ?? '' }),
  beforeLoad: context => context.cause === 'stay' ? { accountPage: undefined } : requireAccount(context),
  loader: async context => context.context.accountPage ?? (await requireAccount(context)).accountPage,
  head: ({ loaderData }) => routeHead(loaderData),
  component: Admin,
})
