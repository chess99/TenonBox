// 由 scripts/generate-modules.mjs 生成。
import type { ModuleStore } from './module.ts'
import { projectStores } from './project.ts'
import m0 from '../modules/billing/store.ts'
import m1 from '../modules/affiliate/store.ts'
import m2 from '../modules/agents/store.ts'
import m3 from '../modules/ai/store.ts'
import m4 from '../modules/content/store.ts'
import m5 from '../modules/showcase/store.ts'
import m6 from '../modules/support/store.ts'
export const moduleStores: readonly ModuleStore[] = [m0, m1, m2, m3, m4, m5, m6, ...projectStores]
