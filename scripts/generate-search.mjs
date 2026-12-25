export function searchRegistry(selected) {
  if (selected.some(key => !/^[a-z][a-z0-9_-]*$/.test(key))) throw new Error('无效的检索模块')
  return [
    '// 由 scripts/generate-modules.mjs 生成。',
    "import type { SearchModule } from './search-types.ts'",
    ...selected.map((name, i) => `import m${i} from '../../modules/${name}/search.ts'`),
    'export const searchModules: ReadonlyArray<[string, SearchModule]> = [',
    ...selected.map((name, i) => `  ['${name}', m${i}],`),
    ']', '',
  ].join('\n')
}
