import { createRouter, type AnyRouter } from '@tanstack/react-router'
import { routeTree } from './routeTree.gen'

// 共享界面使用字符串导航，路由树随安装模块变化。
export function getRouter(): AnyRouter {
  return createRouter({ routeTree })
}
