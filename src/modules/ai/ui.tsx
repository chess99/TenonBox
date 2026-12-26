import { lazy } from 'react'
import { product } from '../../product'
import { lazyRouteComponent } from '@tanstack/react-router'
import { Workflow } from 'lucide-react'
import type { ModuleUi } from '../../ui/module'

export default {
  navigation: [
    [10, product.home === '/create' ? '/' : '/create', '创作台', 'Create'],
    [20, '/chat', '对话', 'Chat'],
  ],
  account: [[10, '/studio', '作品库', 'Library', Workflow]],
  home: { path: '/create', component: lazyRouteComponent(() => import('./ui/Creator'), 'Creator') },
  userTabs: [['tasks', '任务', 'Tasks', lazy(() => import('./ui/Admin'))]],
  menu: [['workspace', 'tasks', '生成任务', 'Tasks', Workflow]],
  Panel: lazy(() => import('./ui/Admin').then((m) => ({ default: m.TaskPanel }))),
} satisfies ModuleUi
