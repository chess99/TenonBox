import { sql } from 'drizzle-orm'
import { activeProviders } from '../providers/index.ts'
import { product } from '../product.ts'
import type { Repo } from './db/repo.ts'

export async function siteHealth(repo: Repo, mode: string, now: number) {
  const [deliveries] = await repo.rows(sql`SELECT COUNT(CASE WHEN status='pending' THEN 1 END) AS pending,
    COUNT(CASE WHEN status='failed' THEN 1 END) AS failed FROM outbox_deliveries`)
  const queues: Record<string, number> = { notificationPending: Number(deliveries.pending),
    notificationFailed: Number(deliveries.failed) }
  const alerts: string[] = []
  if (queues.notificationFailed) alerts.push('review_failed_notifications')
  for (const module of activeProviders()) await module.health?.(repo, now, queues, alerts)
  return { brand: product.brand, mode, checkedAt: now, status: alerts.length ? 'attention' : 'ok', queues, alerts }
}
