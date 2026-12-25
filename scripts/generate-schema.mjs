import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { allModules } from '../src/contracts/modules.ts'

// 表定义使用统一的 Drizzle 构建器接口。仅切换方言依赖，保持两套驱动的静态类型。
const generated = '// 由 scripts/generate-schema.mjs 生成，请修改对应的 SQLite 定义。\n'
export function schemaRegistry(selected, dialect) {
  if (!['pg', 'sqlite'].includes(dialect) || selected.some(key => !/^[a-z][a-z0-9_-]*$/.test(key)))
    throw new Error('无效的数据库模块')
  return [
    '// 由 scripts/generate-schema.mjs 生成。',
    `export * from './core.${dialect}.ts'`,
    `export * from './project.${dialect}.ts'`,
    ...[...selected].sort().map(key => `export * from '../../modules/${key}/schema.${dialect}.ts'`),
    '',
  ].join('\n')
}

export function extensionRegistry(selected) {
  const modules = [...selected].sort()
  if (modules.some(name => !/^[a-z][a-z0-9_-]*$/.test(name))) throw new Error('无效的数据库模块')
  return [
    '// 由 scripts/generate-schema.mjs 生成。',
    "import type { Extension } from './migrations.ts'",
    "import { projectModules } from '../../contracts/project.ts'",
    ...modules.map((name, i) => `import module${i} from '../../modules/${name}/migrations.ts'`),
    'export const extensions: Extension[] = [',
    ...modules.map((_, i) => '  module' + i + ','),
    '  ...Object.entries(projectModules).map(([module, { version }]) => ({module, version, name:module})),',
    ']',
    '',
  ].join('\n')
}

export function generateSchema(root, selected, check = false) {
  function emit(target, data) {
    const path = join(root, target)
    if (existsSync(path) && readFileSync(path, 'utf8') === data) return
    if (check) throw new Error('方言表定义过期，请运行 node scripts/generate-schema.mjs 更新 ' + target)
    writeFileSync(path, data)
  }
  emit('src/platform/db/extensions.ts', extensionRegistry(selected))
  for (const dialect of ['sqlite', 'pg'])
    emit('src/platform/db/schema.' + dialect + '.ts', schemaRegistry(selected, dialect))
  for (const file of ['src/platform/db/core.sqlite.ts', 'src/platform/db/project.sqlite.ts', 'src/platform/identity/sqlite.ts',
    ...selected.map(key => 'src/modules/' + key + '/schema.sqlite.ts')]) {
    const source = readFileSync(join(root, file), 'utf8')
    const pg = source.replace(/(\bfrom\s+['"][.][^'"\n]*[./])sqlite\.ts(?=['"])/g, '$1pg.ts')
    emit(file.replace(/sqlite\.ts$/, 'pg.ts'), generated + pg)
  }
}

if (import.meta.main) {
  const manifest = '.tenonbox.json'
  const selected = existsSync(manifest) ? JSON.parse(readFileSync(manifest, 'utf8')).modules : allModules
  generateSchema(process.cwd(), selected, process.argv.includes('--check'))
}
