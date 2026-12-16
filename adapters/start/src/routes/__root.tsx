import { HeadContent, Outlet, Scripts, createRootRoute } from '@tanstack/react-router'
import type { ReactNode } from 'react'

export const Route = createRootRoute({
  shellComponent: Document,
  component: Outlet,
  head: () => ({
    meta: [
      { charSet: 'utf-8' },
      { name: 'viewport', content: 'width=device-width, initial-scale=1.0' },
      { name: 'theme-color', content: '#ff572f' },
    ],
    links: [{ rel: 'icon', href: '/tenon.svg' }],
  }),
})

function Document({ children }: { children: ReactNode }) {
  return <html lang="zh-CN" suppressHydrationWarning>
    <head>
      <script dangerouslySetInnerHTML={{ __html: "document.documentElement.dataset.theme=localStorage.getItem('theme')||'light'" }} />
      <HeadContent />
    </head>
    <body><div id="root">{children}</div><Scripts /></body>
  </html>
}
