import { sql } from 'drizzle-orm'
import type { ModuleStore } from '../../platform/module.ts'
const text = (value: unknown) => typeof value === 'string' ? value.trim() : ''

export default {
  name: 'showcase',
  async workspace(q, { needs, first }) {
    if (needs('/showcase')) q.s.domain.ownSubmissions = await first('submissions')
  },
  async settlement(q, order) {
    if (order.planId === 'submission')
      q.s.domain.submissions = await q.repo.list('submissions', sql`WHERE order_id=${order.id} AND user_id=${order.userId}`)
  },
  async prepare(q, name, input, id) {
    const { repo } = q, d = q.s.domain, item = text(input.id)
    switch (name) {
      case 'submission.create': return q.config('settings')
      case 'submission.mine': case 'submission.resubmit': case 'submission.withdraw':
      case 'submission.review': case 'submission.unpublish': {
        const ownerOnly = !['submission.review', 'submission.unpublish'].includes(name)
        d.submissions = await q.owned('submissions', ownerOnly
          ? sql`WHERE id=${item} AND user_id=${id} AND workspace_id=${await q.space(id)}` : sql`WHERE id=${item}`)
        const entry = d.submissions[0]
        if (entry && name !== 'submission.mine') d.orders = await repo.list('orders',
          sql`WHERE id=${entry.orderId} AND user_id=${entry.userId} AND workspace_id=${await q.space(entry.userId)}`)
        break
      }
    }
  },
  bind(s, unit) {
    unit.save('submissions', () => s.domain.submissions)
  },
  summary: [
    sql`(SELECT COUNT(*) FROM submissions WHERE status='pending') AS submissions`,
  ],
} satisfies ModuleStore
