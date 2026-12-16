import { ClientOnly, createFileRoute } from '@tanstack/react-router'
import { App } from '../../../../src/ui/main.tsx'
import { metadata } from '../meta.ts'

export const Route = createFileRoute('/$')({
  loader: ({ location }) => metadata({ data: location.pathname }),
  head: ({ loaderData: page }) => page ? {
    meta: [
      { title: page.heading },
      { name: 'description', content: page.description },
      { name: 'robots', content: page.publicPage ? 'index,follow' : 'noindex,nofollow' },
      { property: 'og:title', content: page.heading },
      { property: 'og:description', content: page.description },
      { property: 'og:type', content: page.article ? 'article' : 'website' },
      { property: 'og:image', content: page.origin + '/social.svg' },
      { property: 'og:url', content: page.canonical },
    ],
    links: [{ rel: 'canonical', href: page.canonical }],
  } : {},
  component: Product,
})

function Product() {
  const { article } = Route.useLoaderData()
  return <>
    {article && <noscript><article><h1>{article.title}</h1><p>{article.body}</p></article></noscript>}
    <ClientOnly><App /></ClientOnly>
  </>
}
