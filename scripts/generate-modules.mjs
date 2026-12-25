import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { allModules, modules, validateModules } from '../src/contracts/modules.ts'
import { searchRegistry } from './generate-search.mjs'
import { uiRegistry } from './generate-ui.mjs'
import { providerRegistry } from './generate-providers.mjs'
import { schemaRegistry, extensionRegistry } from './generate-schema.mjs'

const banner = '// 由 scripts/generate-modules.mjs 生成。'
function order(selected) {
  validateModules(selected)
  const sorted = new Set(), pending = new Set()
  function add(name) {
    if (sorted.has(name)) return
    if (!/^[a-z][a-z0-9_-]*$/.test(name) || pending.has(name)) throw Error('模块名或依赖无效 ' + name)
    pending.add(name)
    modules[name].deps.forEach(add)
    pending.delete(name)
    sorted.add(name)
  }
  selected.slice().sort().forEach(add)
  return [...sorted]
}

export function registries(selected) {
  const names = order(selected)
  const imports = file => names.map((key, i) => `import m${i} from '../modules/${key}/${file}.ts'`)
  const refs = names.map((_, i) => 'm' + i).join(', ')
  return {
    'src/modules.gen.ts': [banner,
      'export const installedModules: readonly string[] = ' + JSON.stringify(names),
      'export const installed = (name: string) => installedModules.includes(name)', ''].join('\n'),
    'src/domain/modules.gen.ts': [banner,
      "import { validateDomainModules, type TenonModule, type Services } from './module.ts'",
      "import { projectDomain } from './project.ts'", ...imports('domain'),
      `export const domainModules: readonly TenonModule[] = [${[refs, '...projectDomain'].filter(Boolean).join(', ')}]`,
      'validateDomainModules(domainModules)',
      'export const services: Partial<Services> = {}',
      'for (const module of domainModules) {',
      '  for (const key of Object.keys(module.services ?? {}))',
      "    if (key in services) throw Error('重复注册领域服务 ' + key)",
      '  Object.assign(services, module.services)',
      '}', ''].join('\n'),
    'src/platform/modules.gen.ts': [banner,
      "import type { ModuleStore } from './module.ts'",
      "import { projectStores } from './project.ts'", ...imports('store'),
      `export const moduleStores: readonly ModuleStore[] = [${[refs, '...projectStores'].filter(Boolean).join(', ')}]`, ''].join('\n'),
    'src/platform/db/schema.sqlite.ts': schemaRegistry(names, 'sqlite'),
    'src/platform/db/schema.pg.ts': schemaRegistry(names, 'pg'),
    'src/platform/db/extensions.ts': extensionRegistry(names),
    'src/platform/db/search.gen.ts': searchRegistry(names),
    'src/ui/modules.gen.ts': uiRegistry(names),
    'src/providers/modules.gen.ts': providerRegistry(names),
  }
}

if (import.meta.main) {
  const selected = existsSync('.tenonbox.json') ? JSON.parse(readFileSync('.tenonbox.json','utf8')).modules : allModules
  for (const [path, text] of Object.entries(registries(selected))) {
    if (existsSync(path) && readFileSync(path,'utf8') === text) continue
    if (process.argv.includes('--check')) throw Error('注册表与模块不符 ' + path)
    writeFileSync(path, text)
  }
}
