import type { PanelProps } from '../../ui/module'
import { BusinessInsights } from '../../ui/BusinessInsights'
import { PeriodReport } from '../../ui/PeriodReport'
import { Catalog, Codes } from '../../ui/AdminCommerce'
import { Records } from './records'

export function UserOrders({ userId }: { userId: string }) {
  return <Records operation="billing.orders" userId={userId} />
}

export default function Commerce({ section }: PanelProps) {
  switch (section) {
    case 'orders':
    case 'payments':
    case 'refunds':
      return <Records operation={('billing.' + section) as 'billing.orders' | 'billing.refunds' | 'billing.payments'} />
    case 'subscriptions':
    case 'credits':
    case 'cohorts':
      return <BusinessInsights key={section} section={section} />
    case 'period':
      return <PeriodReport />
    case 'codes':
      return <Codes />
    case 'catalog':
      return <Catalog />
    default:
      return null
  }
}
