'use client'

import dynamic from 'next/dynamic'

// TanStack Router 只在浏览器初始化，共用同一份产品组件和交互逻辑。
const Product = dynamic(() => import('../../../src/ui/main.tsx').then(m => m.TenonApp), { ssr: false })

export default function Client() {
  return <Product />
}
