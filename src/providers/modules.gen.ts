// 由 scripts/generate-providers.mjs 生成。
import type { ProviderModule } from './types.ts'
import provider0 from '../modules/ai/config.ts'
import provider1 from '../modules/billing/config.ts'
export const providerModules: [string, ProviderModule][] = [
  ['ai', provider0],
  ['billing', provider1],
]
