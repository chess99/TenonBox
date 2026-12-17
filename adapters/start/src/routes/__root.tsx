import { HeadContent, Outlet, Scripts, createRootRoute, useMatches } from '@tanstack/react-router'
import type { ReactNode } from 'react'
import { Content } from '../../../../src/ui/Content.tsx'
import { TenonShell } from '../../../../src/ui/main.tsx'
import type { State } from '../../../../src/ui/common.tsx'
import type { RouteData } from '../ssr.ts'

export const Route = createRootRoute({
  shellComponent: Document,
  component: Shell,
  head: () => ({
    meta: [
      { charSet: 'utf-8' },
      { name: 'viewport', content: 'width=device-width, initial-scale=1.0' },
      { name: 'theme-color', content: '#ff572f' },
    ],
    links: [{ rel: 'icon', href: '/tenon.svg' }],
  }),
})

// 外壳跨路由保留会话和弹窗，只有匿名首屏数据参与 SSR。
function Shell() {
  const page = useMatches({ select: matches => matches.at(-1)?.loaderData as RouteData | undefined })
  if (!page) return <Outlet />
  return (
    <TenonShell initialState={page.state as unknown as State} origin={page.info.origin}
      initialPosts={page.posts} initialShowcase={page.showcase} initialArticle={page.info.article}>
      {page.missing ? <Content missing /> : <Outlet />}
    </TenonShell>
  )
}

function Document({ children }: { children: ReactNode }) {
  return <html lang="zh-CN" suppressHydrationWarning>
    <head>
      <script dangerouslySetInnerHTML={{ __html: "document.documentElement.dataset.theme=localStorage.getItem('theme')||'light'" }} />
      <HeadContent />
    </head>
    <body><div id="root">{children}</div><Scripts /></body>
  </html>
}
