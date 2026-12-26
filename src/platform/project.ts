import { loadWallet } from '../modules/billing/platform/db/wallet.ts'
import { sql } from 'drizzle-orm'
import type { ModuleStore } from './module.ts'
import { profilePrice, type ImageProfile } from '../site/profiles.ts'
import { enabled, product } from '../product.ts'
import { accessRights } from '../modules/billing/platform/db/selection.ts'

export const projectStores: ModuleStore[] = [{
  name: 'image-profiles',
  async closeAccount(q, id, space) {
    const where = sql`WHERE workspace_id=${space} AND user_id=${id}`
    const [row] = await q.repo.rows(sql`SELECT COUNT(*) AS n FROM image_profiles ${where}`)
    if (Number(row.n)) q.repo.writes.push({query:sql`DELETE FROM image_profiles ${where}`, expected:Number(row.n)})
  },
  queries: {
    async 'imageProfile.list'({q, userId}) {
      const space = await q.space(userId)
      const items = await q.repo.list<ImageProfile>('imageProfiles',
        sql`WHERE workspace_id=${space} AND user_id=${userId} ORDER BY created_at DESC, id DESC`,
        sql`id,name,format,quality,max_edge`)
      return {items}
    },
  },
  async prepare(q, name, _input, userId) {
    if (name === 'imageProfile.list') return
    const space = await q.space(userId)
    q.s.domain.imageProfiles = await q.repo.list('imageProfiles',
      sql`WHERE workspace_id=${space} AND user_id=${userId}`)
    if (name !== 'imageProfile.save') return
    if (profilePrice()) await loadWallet(q, userId)
    if (enabled('billing') && product.lifetime) await accessRights(q, space)
  },
  bind(s, unit) {
    // prepare 已经读取当前主体的完整集合。未读取时，其他业务的事务不触及这张表。
    if (s.domain.imageProfiles) unit.save('imageProfiles', () => s.domain.imageProfiles, 'replace')
  },
}]
