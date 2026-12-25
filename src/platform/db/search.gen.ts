// 由 scripts/generate-modules.mjs 生成。
import type { SearchModule } from './search-types.ts'
import m0 from '../../modules/billing/search.ts'
import m1 from '../../modules/affiliate/search.ts'
import m2 from '../../modules/agents/search.ts'
import m3 from '../../modules/ai/search.ts'
import m4 from '../../modules/content/search.ts'
import m5 from '../../modules/showcase/search.ts'
import m6 from '../../modules/support/search.ts'
export const searchModules: ReadonlyArray<[string, SearchModule]> = [
  ['billing', m0],
  ['affiliate', m1],
  ['agents', m2],
  ['ai', m3],
  ['content', m4],
  ['showcase', m5],
  ['support', m6],
]
