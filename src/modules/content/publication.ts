import { sql } from 'drizzle-orm'
import type { Selection } from '../../platform/db/select.ts'
import type { Article } from '../../domain/model.ts'
import { check, type Input } from '../../platform/model.ts'
import { addRevision, document, publishRevision } from '../../platform/editorial.ts'

export async function prepare(q: Selection, name: string, input: Input, actor: string) {
  if (name === 'post.get') {
    const [post] = await q.repo.list<Article>('posts', sql`WHERE slug=${String(input.slug)}`,
      sql`posts.*, (SELECT w.version FROM post_works w WHERE w.id=posts.id AND w.published=w.head) AS version`)
    q.s.domain.article = post
    return
  }
  if (name !== 'post.publish' && name !== 'post.remove') return
  const id = String(input.id ?? ''), slug = String(input.slug ?? '').trim().toLowerCase()
  const [work] = await q.repo.rows(sql`SELECT w.*, r.title, r.body, r.category
    FROM post_works w JOIN post_revisions r ON w.id=r.post_id AND w.head=r.seq
    WHERE w.id=${id} OR w.slug=${slug}`)
  if (!work) {
    check(!id, '文章不存在', 404)
    check(input.version === undefined, '新文章不能指定旧版本', 409)
    return
  }
  check(work.user_id === actor || q.s.users.some(u => u.id === actor && u.role === 'admin'), '文章不存在', 404)
  check(work.id === id && (name === 'post.remove' || work.slug === slug),'此路径已被使用',409)
  check(input.version === Number(work.version),'文章版本已变化，请重新打开编辑器',409)
  q.s.domain.article = {
    id, version: Number(work.version), slug: String(work.slug), title: String(work.title), body: String(work.body),
    category: work.category ? String(work.category) : undefined, userId: String(work.user_id),
    createdAt: Number(work.created_at), updatedAt: Number(work.updated_at),
  }
}

export async function persist({ s, repo, now }: Selection) {
  const change = s.domain.publication
  if (!change) return
  const { article, archive, editor, version } = change
  const { id, userId, slug, createdAt } = article
  if (archive) {
    repo.writes.push({ query: sql`UPDATE post_works SET published=NULL, archived_at=${now},
      updated_at=${now},version=version+1 WHERE id=${id} AND version=${version} AND published IS NOT NULL`, expected: 1 })
    repo.writes.push({ query: sql`DELETE FROM posts WHERE id=${id}`, expected: 1 })
    return
  }
  const doc = document(article)
  const [current] = await repo.rows(sql`SELECT w.head,r.category FROM post_works w JOIN post_revisions r
    ON r.post_id=w.id AND r.seq=w.head WHERE w.id=${id}`)
  if (doc.category && doc.category !== current?.category) {
    const [category] = await repo.rows(sql`SELECT retired_at FROM post_categories WHERE key=${doc.category.toLowerCase()}`)
    check(category?.retired_at == null, 'Choose an active category', 409)
  }
  if (doc.images.length) {
    const images = await repo.rows(sql`SELECT id FROM post_images WHERE post_id=${id}
      AND id IN (${sql.join(doc.images.map(value => sql`${value}`), sql`,`)})`)
    check(images.length === doc.images.length, '图片不属于此文章', 409)
  }
  const seq = Number(current?.head ?? 0) + 1
  repo.writes.push({ expected: 1, query: current
    ? sql`UPDATE post_works SET head=${seq},published=${seq},archived_at=NULL,version=version+1,
        updated_at=${now} WHERE id=${id} AND version=${version}`
    : sql`INSERT INTO post_works(id,user_id,slug,head,published,version,created_at,updated_at)
        VALUES(${id},${userId},${slug},1,1,1,${createdAt},${now})` })
  addRevision(repo, id, seq, editor, doc, now)
  publishRevision(repo, id, userId, slug, createdAt, doc, now)
}
