import type { Metadata } from 'next'
import { headers } from 'next/headers'
import { cache } from 'react'
import { pageInfo } from '../../../../src/platform/seo.ts'
import { instance, origin, settings } from '../../server.ts'
import Client from '../client.tsx'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type Props = { params: Promise<{ route?: string[] }> }
const info = cache(async (path: string) => {
  const url = new URL(origin(await headers()) + path)
  return pageInfo(url, (await instance()).store, settings)
})
async function details({ params }: Props) {
  const { route = [] } = await params
  return info('/' + route.map(encodeURIComponent).join('/'))
}

export async function generateMetadata(props: Props): Promise<Metadata> {
  const { heading, description, article, canonical, publicPage, origin } = await details(props)
  return {
    title: heading, description,
    alternates: { canonical },
    robots: { index: publicPage, follow: publicPage },
    openGraph: {
      title: heading, description, type: article ? 'article' : 'website',
      url: canonical, images: [origin + '/social.svg'],
    },
  }
}

export default async function Page(props: Props) {
  const { article } = await details(props)
  return <>
    {article && <noscript><article><h1>{article.title}</h1><p>{article.body}</p></article></noscript>}
    <Client />
  </>
}
