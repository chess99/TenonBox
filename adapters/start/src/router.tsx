import { createRouter, type AnyRouter } from '@tanstack/react-router'
import { routeTree } from './routeTree.gen'

// 外部产品路由由同一通配页面处理，保留字符串导航契约。
export function getRouter(): AnyRouter {
  return createRouter({ routeTree })
}
