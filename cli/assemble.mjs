import { allModules, modules } from './modules.mjs'

export const json = value => Buffer.from(JSON.stringify(value, null, 2) + '\n')

// 共享入口保留普通 TS/TSX。只移除明确标注归属的整行或连续区段，
// 保留选中区段的标记，项目内的 CLI 可以再次离线裁剪。
export function assemble(name, input, selected) {
  if (name === 'package.json' || name === 'package-lock.json') {
    const pkg = JSON.parse(input)
    const root = pkg.packages?.[''] ?? pkg
    let changed = false
    for (const key of allModules) for (const dep of modules[key].npmDeps) {
      if (!selected.includes(key) && Object.hasOwn(root.dependencies, dep)) {
        delete root.dependencies[dep]
        changed = true
      }
    }
    if (!changed) return input
    if (pkg.packages) pruneLock(pkg.packages)
    return json(pkg)
  }
  if (!/^src\/.*\.tsx?$/.test(name)) return input
  const source = input.toString()
  const stack = []
  const lines = source.split('\n').filter((line, i) => {
    const marker = line.match(/(?:\/\/ |\{\/\* )@(module|only|end)(?: (\w+))?(?: \*\/\})?\r?$/)
    if (!marker) return !stack.includes(false)
    const [, kind, key] = marker
    if (kind === 'end' ? key || !stack.length : !allModules.includes(key))
      throw new Error(name + ':' + (i + 1) + ' 无效模块标记')
    const active = !stack.includes(false)
    if (kind === 'end') { stack.pop(); return active }
    if (kind === 'module') stack.push(selected.includes(key))
    return active && selected.includes(key)
  })
  if (stack.length) throw new Error(name + ' 模块区段未结束')
  return Buffer.from(lines.join('\n'))
}

// npm lockfile v3。沿实际安装位置向上解析，保留共享、开发、可选和 peer 依赖。
function pruneLock(packages) {
  const keep = new Set([''])
  for (const path of keep) {
    const pkg = packages[path]
    for (const dep of Object.keys({ ...pkg.dependencies, ...pkg.optionalDependencies,
      ...pkg.peerDependencies, ...(!path && pkg.devDependencies) })) {
      let parent = path
      while (true) {
        const candidate = (parent ? parent + '/' : '') + 'node_modules/' + dep
        if (packages[candidate]) { keep.add(candidate); break }
        if (!parent) break
        parent = parent.slice(0, Math.max(0, parent.lastIndexOf('/node_modules/')))
      }
    }
  }
  for (const path of Object.keys(packages)) if (!keep.has(path)) delete packages[path]
}
