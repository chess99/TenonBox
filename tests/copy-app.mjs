import { cpSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

// 隔离修改源码和配置的测试。副本位于仓库 .data 下，可解析根目录已安装的依赖。
export function copyApp(target) {
  const root = fileURLToPath(new URL('..', import.meta.url))
  for (const name of ['src', 'scripts', 'tests', 'package.json', 'package-lock.json', 'tsconfig.json']) {
    cpSync(join(root, name), join(target, name), { recursive: true, filter: file => !file.endsWith('routeTree.gen.ts') })
  }
}
