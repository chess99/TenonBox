import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { allModules, modules } from '../src/contracts/modules.ts'

export function providerRegistry(selected) {
  const names = [...selected].sort().filter(name => {
    if (!/^[a-z][a-z0-9_-]*$/.test(name) || !Object.hasOwn(modules, name)) throw Error('无效的服务商模块')
    const files = modules[name].files
    if (!files.includes('src/modules/' + name + '/providers.ts')) return false
    if (!files.includes('src/modules/' + name + '/config.ts')) throw Error(name + ' 缺少服务商配置')
    return true
  })
  return [
    '// 由 scripts/generate-providers.mjs 生成。',
    "import type { ProviderModule } from './types.ts'",
    ...names.map((name, n) => `import provider${n} from '../modules/${name}/config.ts'`),
    'export const providerModules: [string, ProviderModule][] = [',
    ...names.map((name, n) => `  ['${name}', provider${n}],`),
    ']',
    '',
  ].join('\n')
}

if (import.meta.main) {
  const selected = existsSync('.tenonbox.json') ? JSON.parse(readFileSync('.tenonbox.json','utf8')).modules : allModules
  const target = 'src/providers/modules.gen.ts'
  const source = providerRegistry(selected)
  if (process.argv.includes('--check')) {
    if (readFileSync(target, 'utf8') !== source) throw Error('请运行 node scripts/generate-providers.mjs 更新服务商注册表')
  } else writeFileSync(target, source)
}
