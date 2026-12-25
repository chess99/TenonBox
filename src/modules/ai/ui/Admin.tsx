import { Records } from '../../billing/ui/Records'

export default function Tasks({ userId }: { userId?: string }) {
  return <Records operation="ai.tasks" userId={userId} />
}

export function TaskPanel() {
  return <Tasks />
}
