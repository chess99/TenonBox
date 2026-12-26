import { createFileRoute } from '@tanstack/react-router'
import { Compressor } from '../site/Compressor.tsx'
import { pageLoader, routeHead } from '../ssr.ts'

export const Route = createFileRoute('/{-$locale}/compress')({
  loader: pageLoader,
  head: ({loaderData}) => routeHead(loaderData),
  component: Compressor,
})
