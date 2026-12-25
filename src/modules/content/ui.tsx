import { lazy } from 'react'
import { lazyRouteComponent } from '@tanstack/react-router'
import { BookOpen } from 'lucide-react'
import type { ModuleUi } from '../../ui/module'

export default {
  navigation: [[50, '/blog', '博客', 'Blog']],
  home: { path: '/blog', component: lazyRouteComponent(() => import('./ui/Journal'), 'Journal') },
  menu: [['content', 'posts', '博客', 'Posts', BookOpen]],
  Panel: lazy(() => import('./ui/Journal').then(({ Posts }) => ({ default: Posts }))),
} satisfies ModuleUi
