import type { Owned } from '../../../domain/model.ts'

export type Article = Owned & { cover?: string; version?: number; title: string; body: string; slug: string; category?: string; updatedAt: number }

export type ContentState = {
  article?: Article
  publication?: { article: Article; version?: number; archive: boolean; editor: string }
}
