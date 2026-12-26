import { enabled } from '../product.ts'
import { modules } from '../contracts/modules.ts'
import { projectUi } from './project.ts'
import type { InstalledUi } from './module.ts'
import ai from '../modules/ai/ui.tsx'
import redeem from '../modules/redeem/ui.tsx'
import billing from '../modules/billing/ui.tsx'
import content from '../modules/content/ui.tsx'
import showcase from '../modules/showcase/ui.tsx'
import affiliate from '../modules/affiliate/ui.tsx'
import support from '../modules/support/ui.tsx'
import agents from '../modules/agents/ui.tsx'

const builtins = { ai, billing, redeem, content, showcase, affiliate, support, agents }
const installedUi: readonly InstalledUi[] = [
  ...Object.entries(builtins).map(([feature, ui]) => ({ feature, routes: modules[feature].routes, ...ui })),
  ...projectUi,
]

export const uiModules = installedUi.filter((module) => enabled(module.feature))

export function visible(path: string) {
  const section = path.startsWith('/blog/') ? '/blog' : path
  const owner = installedUi.find((module) => module.routes.includes(section))
  return !owner || enabled(owner.feature)
}

export function navigation(t: (zh: string, en: string) => string) {
  return uiModules
    .flatMap((module) => module.navigation ?? [])
    .sort(([a], [b]) => a - b)
    .map(([, path, zh, en]) => [path, t(zh, en)])
}
