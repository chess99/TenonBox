import { spawnSync } from 'node:child_process'
import { isBuiltin } from 'node:module'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { basename, dirname, relative, resolve, sep } from 'node:path'
import ts from 'typescript'
import { getTableName } from 'drizzle-orm'
import { getTableConfig as sqliteConfig } from 'drizzle-orm/sqlite-core'
import { getTableConfig as pgConfig } from 'drizzle-orm/pg-core'
import { allowed, coreFiles, distribution, secretPattern } from '../cli/files.mjs'
import { verifyBases, baseDirectory } from '../cli/assemble.mjs'
import { registries } from '../scripts/generate-modules.mjs'
import { checkMessages } from './check-messages.mjs'
import { projectModules } from '../src/contracts/project.ts'
import { allModules, core, catalog as modules, entryFiles, validateModules } from '../cli/modules.mjs'
import { starterFiles } from '../src/contracts/ownership.ts'
import { templateVersion } from '../src/contracts/version.mjs'

const read = file => readFileSync(file, 'utf8')
const lineOf = (file, text) => Math.max(1, read(file).split('\n').findIndex(line => line.includes(text)) + 1)
const errors = []
function fail(file, line, message) {
  errors.push(file + ':' + line + ' ' + message)
}

// 同时检查未入库的源码和已跟踪的文件。生成项目也可在 Git 之外运行。
const ignored = new Set([baseDirectory, '.git', 'node_modules', 'dist', '.data', '.next', '.tanstack', '.wrangler', '.output', '.output-worker', '.nitro', 'coverage', 'test-results', 'playwright-report'])
const generated = new Set(['src/routeTree.gen.ts'])
const files = new Set()
function walk(dir = '') {
  for (const entry of readdirSync(dir || '.', { withFileTypes: true })) {
    const file = dir ? dir + '/' + entry.name : entry.name
    if (entry.isDirectory() && file !== 'adapters' && !ignored.has(entry.name)) walk(file)
    if (entry.isFile() && !generated.has(file)) files.add(file)
  }
}
walk()
const listed = new Set(allowed)
const project = files.has('.tenonbox.json') ? JSON.parse(read('.tenonbox.json')) : null
if (files.has('.tenonbox.json') && (project?.format !== 5 || Object.hasOwn(project, 'sources') || typeof project.version !== 'string' || !project.version ||
    project.framework !== 'start' ||
    !['sqlite', 'pg', 'd1', 'turso'].includes(project.database) || !Array.isArray(project.modules) ||
    !project.files || typeof project.files !== 'object' || Array.isArray(project.files)))
  throw new Error('.tenonbox.json 无效项目清单')
if (!project) {
  if (JSON.parse(read('package.json')).version !== templateVersion)
    fail('src/contracts/version.mjs', lineOf('src/contracts/version.mjs', 'templateVersion'), '发行版本与 package.json 不一致')
  if (files.has('index.html')) fail('index.html', 1, '发行源仍包含旧入口')
  const tracked = spawnSync('git', ['ls-files', '-z'], { encoding: 'utf8', windowsHide: true })
  const sources = new Set([...files, ...(tracked.stdout?.split('\0').filter(file => existsSync(file)) ?? [])])
  for (const file of sources) {
    if (file.startsWith('adapters/')) {
      fail(file, 1, '退役的 adapters 不得重新进入 Git')
      continue
    }
    if (!file.split('/').some(part => ignored.has(part)) && /^(src|scripts|cli|tests|docs|adapters)\//.test(file) &&
        !listed.has(file) && !/(\.tsbuildinfo|\.log|\.DS_Store|\/\.env[^/]*)$/.test(file))
      fail(file, 1, '未登记到 ' + (file.startsWith('src/modules/') ? 'src/contracts/modules.ts' : 'cli/files.mjs'))
  }
}
const selected = project?.modules ?? allModules
const active = [...selected, ...Object.keys(projectModules)]
const features = JSON.parse(read('src/product.json')).features
validateModules(selected)
validateModules(features)
if (features.some(key => !selected.includes(key))) fail('src/product.json', 1, '启用了未安装的模块')
const messages = checkMessages()
errors.push(...messages.errors)
const expectedFiles = new Set(distribution(project?.framework, selected))
for (const [name, content] of Object.entries(registries(selected))) {
  if (!files.has(name) || read(name) !== content) fail(name, 1, '静态注册表与安装模块不符，请运行 node scripts/generate-modules.mjs')
}
if (project) {
  try { verifyBases(process.cwd(), project.files, expectedFiles, registries(selected)) }
  catch (error) { fail('.tenonbox.json',1,error.message) }
  const untracked = new Set(starterFiles)
  const workflow = '.github/workflows/verify.yml'
  if (files.has(workflow) && read(workflow).includes('adapters/'))
    fail(workflow, 1, '工作流不能引用旧的框架适配器')
  for (const file of allowed) {
    if (!expectedFiles.has(file) && files.has(file)) fail(file, 1, '裁剪后仍有分发文件残留')
    if (expectedFiles.has(file) && !untracked.has(file) && !Object.hasOwn(project.files, file))
      fail('.tenonbox.json', 1, '指纹清单与分发范围不符 ' + file)
  }
  for (const file of Object.keys(project.files)) {
    if (!expectedFiles.has(file) || untracked.has(file)) fail('.tenonbox.json', 1, '多余的文件指纹 ' + file)
    if (!/^[a-f0-9]{64}$/.test(project.files[file])) fail('.tenonbox.json', 1, '无效的文件指纹 ' + file)
  }
}
for (const file of files) {
  if (/\.(?:[cm]?[jt]sx?|css|scss|less|html?|svg|mdx?|txt|ya?ml|jsonc?|toml|sql|sh|ps1|py|xml|rst|vue|svelte|pem|key|gitignore|dockerignore|gitattributes)$|(?:^|\/)(?:Dockerfile|LICENSE|NOTICE)$/i.test(file)) {
    const lines = read(file).split('\n')
    for (const [i, line] of lines.entries()) if (secretPattern.test(line)) fail(file, i + 1, '疑似含有私密凭据')
  }
  if (!listed.has(file) || !/^src\/.*\.tsx?$/.test(file)) continue
  if (/\/\/ @(?:only|module|end)\b/.test(read(file))) fail(file, 1, '共享源码不得包含裁剪标记')
}

const config = ts.readConfigFile('tsconfig.json', ts.sys.readFile)
const options = ts.convertCompilerOptionsFromJson(config.config.compilerOptions, process.cwd()).options
const local = path => relative('.', path).split(sep).join('/')
// 按原始清单检查全部内置模块，避免 Set 去重或当前预设恰好未安装而漏报冲突。
const manifest = 'src/contracts/modules.ts'
function issue(key, reason) {
  const entry = String(key).replace(/^src\/modules\/[^/]+\//, '')
  fail(manifest, lineOf(manifest, entry), reason + ' ' + key)
}
const corePaths = new Set(coreFiles)
const moduleEntries = new Set([...entryFiles, 'config.ts', 'providers.ts'])
const ownFiles = new Map(), sharedFiles = new Map()
const moduleFolder = path => /^src\/modules\/([^/]+)\//.exec(path)?.[1]
for (const file of corePaths) {
  if (moduleFolder(file)) fail('cli/files.mjs', lineOf('cli/files.mjs', basename(file)), '模块目录文件不能登记为核心文件 ' + file)
}
for (const name of allModules) {
  const spec = modules[name]
  for (const file of spec.files) {
    const folder = moduleFolder(file)
    if (folder) {
      const entry = file.slice(('src/modules/' + folder + '/').length)
      if (folder !== name) issue(file, name + ' 模块文件属主与目录不一致')
      else if (!moduleEntries.has(entry) && !/^(domain|ui|platform|providers|contracts)\//.test(entry))
        issue(file, '模块实现须放在对应的分层目录')
    } else if (!/^(src\/routes|tests|cli)\//.test(file)) {
      issue(file, '模块独占实现须放在 src/modules/' + name + '/ 下')
    }
    if (ownFiles.has(file)) issue(file, '模块文件重复声明')
    ownFiles.set(file, name)
  }
  for (const file of spec.shared ?? []) {
    if (moduleFolder(file)) issue(file, '跨模块共享文件不能位于独占目录')
    if (!sharedFiles.has(file)) sharedFiles.set(file, new Set())
    if (sharedFiles.get(file).has(name)) issue(file, name + ' 重复登记共享文件')
    sharedFiles.get(file).add(name)
  }
}
for (const [file, owners] of sharedFiles) {
  if (owners.size < 2) issue(file, '共享文件须由至少两个模块声明')
  if (ownFiles.has(file)) issue(file, '共享与独占文件不能混用')
}
for (const file of [...ownFiles.keys(), ...sharedFiles.keys()]) {
  if (corePaths.has(file)) issue(file, '模块文件与 cli/files.mjs 核心清单重复')
  if (file.includes('\\') || file.includes(':') || file.split('/').some(segment => !segment || segment === '.' || segment === '..'))
    issue(file, '模块路径须为规范的项目相对路径')
}
for (const file of expectedFiles) {
  if (files.has(file)) continue
  if (corePaths.has(file)) fail('cli/files.mjs', lineOf('cli/files.mjs', basename(file)), '缺少分发文件 ' + file)
  else issue(file, '缺少分发文件')
}
const routePath = route => 'src/routes/{-$locale}.' + route.slice(1).replaceAll('/', '.') + (route === '/blog' ? '.index' : '') + '.tsx'
for (const [name, spec] of Object.entries(projectModules))
  for (const route of spec.routes) if (!listed.has(routePath(route))) ownFiles.set(routePath(route), name)

const projectEntries = new Set(starterFiles.filter(name => /\/project(?:\.[a-z]+)?\.ts$/.test(name)))
const moduleServer = path => /^src\/modules\/[^/]+\/(?:platform|providers?|config|store|search|migrations?|schema|server)(?:[./]|$)/.test(path)
const moduleUi = path => /^src\/modules\/[^/]+\/(?:ui\/|.*\.tsx$)/.test(path)
const ownerOf = file => ownFiles.get(file) ?? moduleFolder(file)
const contract = path => /^src\/(?:modules\/[^/]+\/)?contracts\//.test(path)
const assemblies = new Set(Object.keys(registries(selected)))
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
    const name = node.text.startsWith('#') ? node.text : node.text.replace(/[?#].+$/, '')
    const resolved = ts.resolveModuleName(name, resolve(file), options, ts.sys).resolvedModule
    const path = resolved && !resolved.isExternalLibraryImport ? local(resolved.resolvedFileName)
      : name.startsWith('.') ? local(resolve(dirname(file), name)) : name.replace(/^\/(?=src\/|cli\/)/, '')
    edges.push({ line, name, path })
  }
  function visit(node) {
    if (file.endsWith('.tsx') && (
      ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) && node.tagName.getText(source) === 'select') ||
      (ts.isCallExpression(node) && ['confirm','window.confirm','globalThis.confirm'].includes(node.expression.getText(source)))
    )) fail(file, source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1, '使用 ChoiceField、隐私单选组或 useConfirmation 代替原生 select / confirm')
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

const drivers = ['pg', 'better-sqlite3', 'sqlite3', 'postgres', '@libsql/client']
const domain = ['@tanstack/react-router', 'react', 'react-dom']
const nodeOnly = name => name.startsWith('node:') || isBuiltin(name)
const matches = (name, packages) => packages.some(p => name === p || name.startsWith(p + '/'))
for (const file of files) {
  if (!/^src\/.*\.[cm]?[jt]sx?$/.test(file)) continue
  for (const { line, name, path } of imports(file)) {
    if (path && !assemblies.has(file)) {
      const owner = ownerOf(file), dependency = ownerOf(path)
      const sources = sharedFiles.get(file) ?? [owner]
      const targets = sharedFiles.get(path) ?? (dependency ? new Set([dependency]) : undefined)
      if (targets) for (const source of sources) {
        if (projectEntries.has(file) && dependency && Object.hasOwn(projectModules, dependency)) continue
        if (targets.has(source) || modules[source]?.deps.some(dep => targets.has(dep))) continue
        fail(file, line, (source ?? 'core') + ' 未声明对 ' + [...targets].join(' / ') + ' 的模块依赖 ' + name)
      }
    }
    if (path && matches(path, ['cli'])) fail(file, line, 'src 禁止依赖 CLI ' + name)
    if (contract(file) && (!path || !contract(path)))
      fail(file, line, '契约层只能依赖其他契约 ' + name)
  }
  const ui = /^src\/(ui|components|lib)\//.test(file) || moduleUi(file)
  if (!ui && !/^src\/(?:modules\/[^/]+\/)?domain[./]/.test(file)) continue
  const domainTest = !ui && /\.test\.ts$/.test(file)
  for (const { line, name, path } of imports(file)) {
    if (!name) fail(file, line, '无法静态确定导入目标')
    else if (moduleServer(path) || matches(path, ['src/platform', 'src/providers']) || matches(name, ['drizzle-orm', ...drivers]) ||
      (nodeOnly(name) && !(domainTest && ['node:assert/strict', 'node:test'].includes(name))) ||
      (!ui && (moduleUi(path) || matches(path, ['src/ui', 'src/components', 'src/lib']) || matches(name, domain))))
      fail(file, line, (ui ? '前端层' : '领域层') + '禁止依赖 ' + name)
  }
}

const visited = new Set()
function trace(file) {
  if (visited.has(file) || !files.has(file)) return
  visited.add(file)
  for (const { line, name, path } of imports(file)) {
    if (!name) fail(file, line, 'Workers 无法静态确定导入目标')
    else if ((nodeOnly(name) && !(file === 'src/platform/db/hyperdrive.ts' && name === 'node:async_hooks')) || (matches(name, drivers) && !(name === 'pg' && ['src/platform/db/runtime.pg.ts','src/platform/db/hyperdrive.ts'].includes(file))) || /^(runtime\.node|local|backup)(\.[cm]?[jt]s)?$/.test(basename(path)))
      fail(file, line, 'Workers 依赖链禁止引入 ' + name)
    else if (files.has(path) && /\.[cm]?[jt]sx?$/.test(path)) trace(path)
    else if (name.startsWith('.') && !files.has(path)) fail(file, line, 'Workers 缺少本地依赖 ' + name)
  }
}
trace('src/platform/runtime.worker.server.ts')
trace('src/platform/worker-cron.ts')
trace('src/platform/db/runtime.ts')

// 加载真实注册表和方言元数据前先完成静态检查，避免执行违规导入。
if (!errors.length) await checkModules()
if (errors.length) {
  console.error(errors.join('\n'))
  process.exitCode = 1
} else {
  console.log('架构检查通过：领域层、前端层、Workers（' + visited.size + ' 个文件）、分发清单、凭据检查')
}

async function checkModules() {
  const { operations } = await import('../src/domain/index.ts')
  const { featureFor } = await import('../src/platform/features.ts')
  const sqlite = await import('../src/platform/db/schema.sqlite.ts')
  const pg = await import('../src/platform/db/schema.pg.ts')
  const pkg = JSON.parse(read('package.json'))
  const lock = JSON.parse(read('package-lock.json')).packages
  for (const dep of new Set(Object.values(modules).flatMap(spec => spec.npmDeps))) {
    const present = selected.some(key => modules[key].npmDeps.includes(dep))
    const declares = root => ['dependencies', 'devDependencies'].some(group => Object.hasOwn(root[group] ?? {}, dep))
    if (declares(pkg) !== present || declares(lock['']) !== present || (present && !lock['node_modules/' + dep]))
      fail('package.json', 1, '专属依赖与模块不符 ' + dep)
  }
  const owners = { tables: new Map(), operations: new Map(), routes: new Map() }
  for (const [key, spec] of Object.entries({ core, ...modules })) {
    if (key !== 'core' && !active.includes(key)) continue
    for (const [field, map] of Object.entries(owners)) {
      for (const item of spec[field] ?? []) {
        if (map.has(item)) issue(item, field + ' 重复声明')
        map.set(item, key)
      }
    }
    for (const dep of spec.deps ?? []) if (!Object.hasOwn(modules, dep) || dep === key) issue(key, '无效依赖 ' + dep)
    for (const dep of spec.npmDeps ?? []) if (!['dependencies','devDependencies'].some(k => Object.hasOwn(pkg[k] ?? {}, dep))) issue(dep, '缺少 npm 依赖')
    for (const name of [...spec.operations, ...(spec.platformActions ?? [])]) {
      if ((featureFor(name) ?? 'core') !== key) issue(name, '与 src/platform/features.ts 归属不符')
    }
  }
  for (const [key, spec] of Object.entries(projectModules)) {
    for (const dep of spec.deps) if (!active.includes(dep) || !features.includes(dep) && !Object.hasOwn(projectModules,dep))
      issue(key, '自有模块依赖未启用 ' + dep)
  }
  function compare(expected, actual, label, extensible) {
    const reserved = extensible && new Set(allModules.flatMap(key => modules[key][extensible]))
    const seen = new Set()
    for (const item of actual) {
      if (seen.has(item)) issue(item, label + ' 重复注册')
      if (!expected.has(item) && (!project || !reserved || reserved.has(item))) issue(item, label + ' 未声明')
      seen.add(item)
    }
    for (const item of expected.keys()) if (!seen.has(item)) issue(item, label + ' 无对应实现')
  }
  compare(owners.operations, operations.map(o => o.name), '操作', 'operations')
  const { moduleStores } = await import('../src/platform/modules.gen.ts')
  const { domainModules } = await import('../src/domain/modules.gen.ts')
  for (const list of [domainModules, moduleStores]) compare(new Set(active), list.map(mod => mod.name), '模块')
  for (const mod of moduleStores) {
    if (Object.hasOwn(projectModules, mod.name)) {
      const spec = projectModules[mod.name]
      const matches = name => operations.find(action => action.name === name && owners.operations.get(name) === mod.name)
      for (const {operation} of spec.delegations ?? [])
        if (matches(operation)?.role !== 'admin') issue(operation,'只允许委派本模块的管理操作')
      const handlers = [...Object.keys(mod.search?.lists ?? {}), ...Object.keys(mod.search?.reports ?? {})]
      for (const name of handlers) if (matches(name)?.write !== false || mod.reports?.includes(name)) issue(name,'查询归属或注册冲突')
      for (const name of spec.lists ?? []) if (!handlers.includes(name) && !mod.reports?.includes(name)) issue(name,'列表缺少检索实现')
    }
    compare(new Set(modules[mod.name].platformActions ?? []), Object.keys(mod.commands ?? {}), '平台动作')
    for (const name of mod.reports ?? []) if (owners.operations.get(name) !== mod.name) issue(name, '报表归属不符')
  }
  for (const mod of domainModules) {
    for (const op of [...mod.actions, ...mod.queries])
      if (owners.operations.get(op.meta.name) !== mod.name) issue(op.meta.name, '领域模块归属不符')
  }
  function topology(tables, config, dialect) {
    const schema = Object.values(tables).map(config)
    const names = schema.map(t => t.name)
    compare(owners.tables, names, dialect + ' 表', 'tables')
    const columns = schema.flatMap(t => t.columns.map(c => [t.name, c.name, c.dataType, c.notNull].join('.')))
    const edges = []
    for (const table of schema) {
      const owner = owners.tables.get(table.name)
      for (const fk of table.foreignKeys) {
        const ref = fk.reference()
        const target = getTableName(ref.foreignTable)
        const parent = owners.tables.get(target)
        if (!names.includes(target) || (owner && parent !== 'core' && parent !== owner && !modules[owner]?.deps.includes(parent)))
          issue(table.name, dialect + ' 外键缺少模块依赖，目标表 ' + target)
        edges.push(table.name + '.' + ref.columns.map(c => c.name) + ' -> ' + target + '.' + ref.foreignColumns.map(c => c.name))
      }
    }
    return { names, columns, edges }
  }
  const local = topology(sqlite, sqliteConfig, 'SQLite')
  const remote = topology(pg, pgConfig, 'PostgreSQL')
  compare(new Set(local.names), remote.names, '方言表')
  compare(new Set(local.columns), remote.columns, '方言列')
  compare(new Set(local.edges), remote.edges, '外键')
  const routes = [...owners.routes.keys()]
  for (const path of routes) {
    if (path === '/') {
      if (Object.hasOwn(projectModules, owners.routes.get(path))) issue(path,'项目路由不能遮蔽根页面')
      continue
    }
    const file = routePath(path)
    if (Object.hasOwn(projectModules, owners.routes.get(path)) && (listed.has(file) || /^\/(?:api|_serverFn|zh)(?:\/|$)/.test(path))) issue(path, '项目路由不能遮蔽已有入口')
    if ((!Object.hasOwn(projectModules, owners.routes.get(path)) && ownFiles.get(file) !== owners.routes.get(path)) || !files.has(file)) issue(path, '缺少所属模块的页面文件')
  }
  if (!errors.length) console.log(expectedFiles.size + ' 个分发文件，' + active.length + ' 个模块，' + local.names.length + ' 张表，' +
    local.edges.length + ' 条外键，' + operations.length + ' 个操作，' + routes.length + ' 个路由入口，' + messages.checked + ' 条静态提示')
}
