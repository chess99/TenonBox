import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { allModules, modules } from './modules.mjs'

export const json = value => Buffer.from(JSON.stringify(value, null, 2) + '\n')

const groups = ['dependencies', 'devDependencies', 'scripts']
export function templatePackage(pkg, selected) {
  const required = new Set(selected.flatMap(key => modules[key].npmDeps))
  const target = structuredClone(pkg)
  for (const dep of allModules.flatMap(key => modules[key].npmDeps)) {
    if (required.has(dep)) continue
    for (const group of ['dependencies', 'devDependencies']) delete target[group][dep]
  }
  return target
}

export function packageBase(pkg) {
  return Object.fromEntries(groups.map(key => [key, pkg[key] ?? {}]))
}

// 按字段做三方合并。当项目和发行版同时改了同一依赖时，不替用户决定版本。
export function mergePackage(base, current, incoming, conflicts) {
  const merged = structuredClone(current)
  for (const group of groups) {
    const prior = base[group], next = incoming[group]
    const mine = merged[group] ??= {}
    for (const key of new Set([...Object.keys(prior), ...Object.keys(next)])) {
      if (prior[key] === next[key] || mine[key] === next[key]) continue
      if (mine[key] !== prior[key]) {
        conflicts.push('package.json#' + group + '.' + key)
        continue
      }
      if (next[key] === undefined) delete mine[key]
      else mine[key] = next[key]
    }
  }
  return merged
}

// 在一次性目录里让 npm 解析 peer、可选和跨平台依赖。规划失败不触碰项目。
export function lockfile(pkg, seed) {
  const dir = mkdtempSync(join(tmpdir(), 'tenon-lock-'))
  try {
    writeFileSync(join(dir, 'package.json'), pkg)
    writeFileSync(join(dir, 'package-lock.json'), seed)
    const npm = join(dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js')
    const args = ['install','--package-lock-only','--ignore-scripts','--no-audit','--no-fund','--prefer-offline','--fetch-retries=1']
    const command = existsSync(npm) ? [process.execPath, npm] : ['npm']
    const result = spawnSync(command[0], [...command.slice(1), ...args], { cwd:dir, windowsHide:true, encoding:'utf8' })
    if (result.status !== 0) {
      const cause = result.error?.code ?? result.stderr?.match(/npm error code (\w+)/)?.[1] ?? result.status
      throw new Error('npm 解析依赖失败（' + cause + '），请检查 npm 与依赖来源')
    }
    return readFileSync(join(dir,'package-lock.json'))
  } finally { rmSync(dir, { recursive: true, force: true }) }
}

export function workflow({ database }) {
  const postgres = database === 'pg' ? `
    services:
      postgres:
        image: postgres:17-alpine
        env:
          POSTGRES_PASSWORD: local-ci-only
          POSTGRES_DB: acceptance
        ports:
          - 5432:5432
        options: >-
          --health-cmd "pg_isready -U postgres -d acceptance"
          --health-interval 5s --health-timeout 3s --health-retries 10` : ''
  const connection = database === 'pg' ? `
        env:
          TEST_POSTGRES_URL: postgresql://postgres:local-ci-only@127.0.0.1:5432/acceptance` : ''
  const worker = database === 'd1' ? `
      - run: npm run build:worker
      - run: npx wrangler deploy --dry-run --config .output-worker/server/wrangler.json --outdir .data/worker` : ''
  return Buffer.from(`name: Verify
on:
  push:
  pull_request:

permissions:
  contents: read

jobs:
  verify:
    runs-on: ubuntu-latest${postgres}
    steps:
      - uses: actions/checkout@v4
        with:
          persist-credentials: false
      - uses: actions/setup-node@v4
        with:
          node-version: '22.22.0'
          cache: npm
      - run: npm ci
      - run: npm run check:arch
      - run: npm test${connection}
      - run: npm run build${worker}
      - run: npx playwright install --with-deps chromium
      - run: npm run test:e2e
`)
}
