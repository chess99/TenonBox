import { lazy } from 'react'
import { Headphones } from 'lucide-react'
import type { ModuleUi } from '../../ui/module'

export default {
  account: [[40, '/support', '支持工单', 'Support']],
  menu: [['workspace', 'tickets', '工单', 'Support', Headphones]],
  Panel: lazy(() => import('./admin')),
} satisfies ModuleUi
