import { editorial } from './platform/editorial.ts'
import type { ModuleStore } from '../../platform/module.ts'
import { prepare, persist } from './platform/publication.ts'

export default {
  name: 'content',
  prepare, persist,
  async route({ path, store, req, files }) {
    if (path === '/api/editorial' || path.startsWith('/api/editorial/') || path.startsWith('/api/blog-images/'))
      return editorial(store, req, files)
  },
} satisfies ModuleStore
