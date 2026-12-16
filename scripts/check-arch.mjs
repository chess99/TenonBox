import { spawnSync } from 'node:child_process'
import { readFileSync, readdirSync } from 'node:fs'
import { basename, dirname, relative, resolve, sep } from 'node:path'
import ts from 'typescript'
import { getTableName } from 'drizzle-orm'
import { getTableConfig as sqliteConfig } from 'drizzle-orm/sqlite-core'
import { getTableConfig as pgConfig } from 'drizzle-orm/pg-core'
import { allowed, distribution } from '../cli/files.mjs'
import { assemble } from '../cli/assemble.mjs'
import { allModules, core, modules, validateModules } from '../cli/modules.mjs'

const read = file => readFileSync(file, 'utf8')
const lineOf = (file, text) => Math.max(1, read(file).split('\n').findIndex(line => line.includes(text)) + 1)
const errors = []
function fail(file, line, message) {
  errors.push(file + ':' + line + ' ' + message)
}

// 同时检查未入库的源码和已跟踪的文件。生成项目也可在 Git 之外运行。
const ignored = new Set(['.git', 'node_modules', 'dist', '.data', '.next', '.tanstack', '.wrangler', 'coverage'])
const generated = new Set(['adapters/start/src/routeTree.gen.ts', 'adapters/next/next-env.d.ts'])
const files = new Set()
function walk(dir = '') {
  for (const entry of readdirSync(dir || '.', { withFileTypes: true })) {
    const file = dir ? dir + '/' + entry.name : entry.name
    if (entry.isDirectory() && !ignored.has(entry.name)) walk(file)
    if (entry.isFile() && !generated.has(file)) files.add(file)
  }
}
walk()
const tracked = spawnSync('git', ['ls-files', '-z'], { encoding: 'utf8', windowsHide: true })
const sources = new Set(files)
for (const file of tracked.stdout?.split('\0') ?? []) {
  if (file && !file.split('/').some(part => ignored.has(part))) sources.add(file)
}
const listed = new Set(allowed)
for (const file of sources) {
  if (/^(src|scripts|cli|tests|docs|adapters)\//.test(file) && !listed.has(file) &&
      !/(\.tsbuildinfo|\.log|\.DS_Store|\/\.env[^/]*)$/.test(file)) fail(file, 1, '未登记到 cli/files.mjs')
}
const project = files.has('.tenonbox.json') ? JSON.parse(read('.tenonbox.json')) : null
const selected = project?.modules ?? allModules
const features = JSON.parse(read('src/product.json')).features
validateModules(selected)
validateModules(features)
if (features.some(key => !selected.includes(key))) fail('src/product.json', 1, '启用了未安装的模块')
if (project && (project.format !== 1 || !['vite', 'next', 'start'].includes(project.framework) || !project.files))
  fail('.tenonbox.json', 1, '无效项目清单')
const expectedFiles = new Set(distribution(project?.framework, selected))
if (!project && (allowed.length < 170 || selected.length !== 7))
  fail('cli/files.mjs', 1, '完整发行清单不应少于 170 个文件、7 个模块')
if (project) {
  for (const file of allowed) {
    if (!expectedFiles.has(file) && files.has(file)) fail(file, 1, '裁剪后仍有分发文件残留')
    if (file !== 'src/product.json' && expectedFiles.has(file) !== Object.hasOwn(project.files, file))
      fail('.tenonbox.json', 1, '指纹清单与分发范围不符 ' + file)
  }
  for (const file of Object.keys(project.files)) {
    if (!expectedFiles.has(file)) fail('.tenonbox.json', 1, '多余的文件指纹 ' + file)
  }
}
for (const file of files) {
  if (!/^src\/.*\.tsx?$/.test(file)) continue
  const source = readFileSync(file)
  if (!source.equals(assemble(file, source, selected))) fail(file, 1, '裁剪后仍有模块代码残留')
}
for (const file of expectedFiles) {
  if (!files.has(file)) fail('cli/files.mjs', lineOf('cli/files.mjs', basename(file)), '缺少分发文件 ' + file)
}

// 标识按 UTF-8 十六进制维护。诊断只包含位置，不回显受限文本。
const terms = [
  '7368697066617374', '73686970616e79', '73686970616169', '736869706b6974', '7368697073616173',
  '6d616b6572736b6974', '6d616b65726b6974', '6d6b73616173', '73616173666c79', '73616173626f6c64',
  '7375706173746172746572', '717569636b657273616173', '6c61756e636866617374', '6e65787462617365',
  '626f696c657273616173', '696e64696573746172746572', '61796973616173', '73686970666173746572',
].map(hex => Buffer.from(hex, 'hex').toString().replace(/[-_]/g, ''))
for (const file of files) {
  if (!/\.(?:[cm]?[jt]sx?|css|scss|less|html?|svg|mdx?|txt|ya?ml|jsonc?|toml|sql|sh|ps1|py|xml|rst|vue|svelte|gitignore|dockerignore|gitattributes)$|(?:^|\/)(?:Dockerfile|LICENSE)$/i.test(file)) continue
  const lines = read(file).split('\n')
  for (const [i, line] of lines.entries()) {
    const normalized = line.normalize('NFKC').toLowerCase().replace(/[-_]/g, '')
    if (terms.some(term => normalized.includes(term))) fail(file, i + 1, '命中洁净室受限词表')
  }
}

const config = ts.readConfigFile('tsconfig.json', ts.sys.readFile)
const options = ts.convertCompilerOptionsFromJson(config.config.compilerOptions, process.cwd()).options
const local = path => relative('.', path).split(sep).join('/')
const parsed = new Map()
function imports(file) {
  if (parsed.has(file)) return parsed.get(file)
  const source = ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest)
  const edges = []
  function add(node) {
    const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1
    if (!ts.isStringLiteralLike(node)) {
      edges.push({ line, name: '' })
      return
    }
    const name = node.text.replace(/[?#].+$/, '')
    const resolved = ts.resolveModuleName(name, resolve(file), options, ts.sys).resolvedModule
    const path = resolved && !resolved.isExternalLibraryImport ? local(resolved.resolvedFileName)
      : name.startsWith('.') ? local(resolve(dirname(file), name)) : name.replace(/^\/src\//, 'src/')
    edges.push({ line, name, path })
  }
  function visit(node) {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier) add(node.moduleSpecifier)
    if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) add(node.argument.literal)
    if (ts.isExternalModuleReference(node)) add(node.expression)
    if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        ts.isIdentifier(node.expression) && node.expression.text === 'require')) add(node.arguments[0] ?? node)
    ts.forEachChild(node, visit)
  }
  visit(source)
  parsed.set(file, edges)
  return edges
}

const domain = ['drizzle-orm', 'pg', 'mysql2', 'node:sqlite', '@tanstack/react-router', 'react']
const worker = ['pg', 'mysql2', 'node:sqlite', 'node:fs', 'node:child_process', 'fs', 'child_process']
const matches = (name, packages) => packages.some(p => name === p || name.startsWith(p + '/'))
for (const file of files) {
  if (!/^src\/(domain|ui)\/.*\.tsx?$/.test(file)) continue
  const ui = file.startsWith('src/ui/')
  for (const { line, name, path } of imports(file)) {
    if (!name) fail(file, line, '无法静态确定导入目标')
    else if (matches(path, ['src/platform', 'src/providers']) ||
      (ui ? name.startsWith('node:') || matches(name, ['drizzle-orm']) : matches(path, ['src/ui']) || matches(name, domain)))
      fail(file, line, (ui ? '前端层' : '领域层') + '禁止依赖 ' + name)
  }
}

const visited = new Set()
function trace(file) {
  if (visited.has(file) || !files.has(file)) return
  visited.add(file)
  for (const { line, name, path } of imports(file)) {
    if (!name) fail(file, line, 'Workers 无法静态确定导入目标')
    else if (matches(name, worker) || /^(runtime\.node|local|backup)(\.[cm]?[jt]s)?$/.test(basename(path)))
      fail(file, line, 'Workers 依赖链禁止引入 ' + name)
    else if (files.has(path) && /\.[cm]?[jt]sx?$/.test(path)) trace(path)
    else if (name.startsWith('.') && !files.has(path)) fail(file, line, 'Workers 缺少本地依赖 ' + name)
  }
}
trace('src/platform/worker.ts')
trace('src/platform/db/runtime.ts')

// 加载真实注册表和方言元数据前先完成静态检查，避免执行违规导入。
if (!errors.length) await checkModules()
if (errors.length) {
  console.error(errors.join('\n'))
  process.exitCode = 1
} else {
  console.log('架构检查通过：领域层、前端层、Workers（' + visited.size + ' 个文件）、分发清单、洁净室词表')
}

async function checkModules() {
  const { operations } = await import('../src/domain/index.ts')
  const { featureFor } = await import('../src/platform/features.ts')
  const sqlite = await import('../src/platform/db/schema.sqlite.ts')
  const pg = await import('../src/platform/db/schema.pg.ts')
  const pkg = JSON.parse(read('package.json'))
  const lock = JSON.parse(read('package-lock.json')).packages
  for (const [key, spec] of Object.entries(modules)) for (const dep of spec.npmDeps) {
    const present = selected.includes(key)
    if (Object.hasOwn(pkg.dependencies, dep) !== present ||
        Object.hasOwn(lock[''].dependencies, dep) !== present || !!lock['node_modules/' + dep] !== present)
      fail('package.json', 1, '专属依赖与模块不符 ' + dep)
  }
  const manifest = 'cli/modules.mjs'
  const issue = (key, reason) => fail(manifest, lineOf(manifest, key), reason + ' ' + key)
  const owners = { tables: new Map(), operations: new Map(), routes: new Map(), files: new Map(), npmDeps: new Map() }
  for (const [key, spec] of Object.entries({ core, ...modules })) {
    if (key !== 'core' && !selected.includes(key)) continue
    for (const [field, map] of Object.entries(owners)) {
      for (const item of spec[field] ?? []) {
        if (map.has(item)) issue(item, field + ' 重复声明')
        map.set(item, key)
      }
    }
    for (const dep of spec.deps ?? []) if (!Object.hasOwn(modules, dep) || dep === key) issue(key, '无效依赖 ' + dep)
    for (const file of spec.files ?? []) if (!listed.has(file)) issue(file, '模块文件未登记')
    for (const dep of spec.npmDeps ?? []) if (!Object.hasOwn(pkg.dependencies, dep)) issue(dep, '缺少 npm 依赖')
    for (const name of [...spec.operations, ...(spec.platformActions ?? [])]) {
      if ((featureFor(name) ?? 'core') !== key) issue(name, '与 src/platform/features.ts 归属不符')
    }
  }
  function compare(expected, actual, label) {
    const seen = new Set()
    for (const item of actual) {
      if (seen.has(item)) issue(item, label + ' 重复注册')
      if (!expected.has(item)) issue(item, label + ' 未声明')
      seen.add(item)
    }
    for (const item of expected.keys()) if (!seen.has(item)) issue(item, label + ' 无对应实现')
  }
  compare(owners.operations, operations.map(o => o.name), '操作')
  const actions = ts.createSourceFile('actions.ts', read('src/platform/actions.ts'), ts.ScriptTarget.Latest)
  const platform = new Set(allModules.flatMap(key => modules[key].platformActions ?? []))
  const registered = []
  function inspectAction(node) {
    if (ts.isIfStatement(node) && ts.isBinaryExpression(node.expression)) {
      const { left, operatorToken, right } = node.expression
      if (operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken && left.getText(actions) === 'name' &&
          ts.isStringLiteral(right) && platform.has(right.text)) registered.push(right.text)
    }
    ts.forEachChild(node, inspectAction)
  }
  inspectAction(actions)
  compare(new Set(selected.flatMap(key => modules[key].platformActions ?? [])), registered, '平台动作')
  function topology(tables, config, dialect) {
    const schema = Object.values(tables).map(config)
    compare(owners.tables, schema.map(t => t.name), dialect + ' 表')
    const edges = []
    for (const table of schema) {
      const owner = owners.tables.get(table.name)
      for (const fk of table.foreignKeys) {
        const ref = fk.reference()
        const target = getTableName(ref.foreignTable)
        const parent = owners.tables.get(target)
        if (!parent || (parent !== 'core' && parent !== owner && !modules[owner]?.deps.includes(parent)))
          issue(table.name, dialect + ' 外键缺少模块依赖，目标表 ' + target)
        edges.push(table.name + '.' + ref.columns.map(c => c.name) + ' -> ' + target + '.' + ref.foreignColumns.map(c => c.name))
      }
    }
    return edges
  }
  const edges = topology(sqlite, sqliteConfig, 'SQLite')
  compare(new Set(edges), topology(pg, pgConfig, 'PostgreSQL'), '外键')
  const routeFile = 'src/ui/routes.ts'
  const source = ts.createSourceFile(routeFile, read(routeFile), ts.ScriptTarget.Latest)
  const routes = []
  for (const stmt of source.statements) {
    if (!ts.isVariableStatement(stmt)) continue
    for (const decl of stmt.declarationList.declarations) {
      if (decl.name.getText(source) !== 'sections' || !decl.initializer || !ts.isObjectLiteralExpression(decl.initializer)) continue
      for (const prop of decl.initializer.properties) {
        if (!ts.isPropertyAssignment(prop) || !ts.isStringLiteralLike(prop.name) || !ts.isStringLiteralLike(prop.initializer)) {
          fail(routeFile, source.getLineAndCharacterOfPosition(prop.getStart(source)).line + 1, '路由与模块须显式声明')
          continue
        }
        const path = prop.name.text
        routes.push(path)
        if (owners.routes.get(path) !== prop.initializer.text) issue(path, '路由归属不符')
      }
    }
  }
  compare(owners.routes, routes, '路由')
  if (!project && (owners.tables.size !== 34 || operations.length !== 66 || routes.length !== 12))
    issue('core', '完整发行源须提供 34 张表、66 个操作、12 个路由入口')
  if (!errors.length) console.log(expectedFiles.size + ' 个分发文件，' + selected.length + ' 个模块，' + owners.tables.size + ' 张表，' +
    edges.length + ' 条外键，' + operations.length + ' 个操作，' + routes.length + ' 个路由入口')
}
