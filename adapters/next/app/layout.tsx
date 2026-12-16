import type { ReactNode } from 'react'
import type { Metadata, Viewport } from 'next'

export const metadata: Metadata = { icons: { icon: '/tenon.svg' } }
export const viewport: Viewport = { themeColor: '#ff572f' }

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="zh-CN" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: "document.documentElement.dataset.theme=localStorage.getItem('theme')||'light'" }} />
      </head>
      <body><div id="root">{children}</div></body>
    </html>
  )
}
