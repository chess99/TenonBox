import { lazy } from 'react'
import { BadgeCheck, KeyRound } from 'lucide-react'
import type { ModuleUi } from '../../ui/module'

export default {
  account: [[70, '/keys', '访问令牌', 'API keys']],
  menu: [
    ['system', 'approvals', '审批', 'Approvals', BadgeCheck],
    ['system', 'agents', '令牌', 'Agents', KeyRound],
  ],
  Panel: lazy(() => import('./ui/Admin')),
} satisfies ModuleUi
