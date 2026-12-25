import { enabled } from '../product.ts'
import { installedUi } from './modules.gen.ts'

export const uiModules = installedUi.filter((module) => enabled(module.feature))

export function visible(path: string) {
  const section = path.startsWith('/blog/') ? '/blog' : path
  const owner = installedUi.find((module) => module.routes.includes(section))
  return !owner || enabled(owner.feature)
}

export function navigation(slot: 'navigation' | 'account', t: (zh: string, en: string) => string) {
  return uiModules
    .flatMap((module) => module[slot] ?? [])
    .sort(([a], [b]) => a - b)
    .map(([, path, zh, en]) => [path, t(zh, en)])
}
