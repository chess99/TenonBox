import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { createHash } from 'node:crypto'
import { isUtf8 } from 'node:buffer'
import { deflateRawSync, inflateRawSync } from 'node:zlib'
import { isDeepStrictEqual } from 'node:util'
import { basename, delimiter, dirname, isAbsolute, join } from 'node:path'
import { allModules, modules } from './modules.mjs'

export const json = value => Buffer.from(JSON.stringify(value, null, 2) + '\n')

export const hash = data => data == null ? null : createHash('sha256').update(data).digest('hex')

const packageDeps = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']
const groups = [...packageDeps, 'peerDependenciesMeta', 'scripts', 'engines', 'overrides']
const record = value => value && typeof value === 'object' && !Array.isArray(value)
const own = (data, key) => Object.hasOwn(data, key) ? data[key] : undefined
const fingerprint = value => value === undefined ? undefined : hash(JSON.stringify(value))
const digest = /^[0-9a-f]{64}$/

function requiredDeps(selected) {
  return new Set(selected.flatMap(key => modules[key].npmDeps))
}
export function templatePackage(pkg, selected) {
  const required = requiredDeps(selected)
  const target = structuredClone(pkg)
  for (const dep of requiredDeps(allModules)) {
    if (required.has(dep)) continue
    for (const group of packageDeps) if (target[group]) delete target[group][dep]
  }
  return target
}

// 仅保存发行版各字段的摘要。用户添加的依赖、脚本地址和私有配置不进入清单。
export function packageBase(pkg) {
  return Object.fromEntries(groups.map(group => {
    const data = pkg[group] ?? {}
    if (!record(data)) throw Error('package.json 字段格式错误 ' + group)
    return [group, Object.fromEntries(Object.entries(data).map(([key, value]) => [key, fingerprint(value)]))]
  }))
}

export function validatePackageBase(base) {
  if (!record(base) || Object.keys(base).some(group => !groups.includes(group)) ||
      groups.some(group => !record(base[group]) || Object.values(base[group]).some(value =>
        typeof value !== 'string' || !digest.test(value)))) throw Error('无效的 package.json 字段指纹')
}

// 增删模块只改变对应模块独占的依赖。未变化的字段沿用上次发行摘要，即使本地已有二次开发。
export function modulePackageBase(base, incoming, installed, selected) {
  const before = requiredDeps(installed), after = requiredDeps(selected)
  const next = structuredClone(base)
  for (const key of before) if (!after.has(key)) {
    for (const group of packageDeps) delete next[group][key]
  }
  for (const key of after) if (!before.has(key)) {
    const group = packageDeps.find(group => Object.hasOwn(incoming[group] ?? {}, key))
    if (!group) throw Error('发行源缺少模块依赖 ' + key)
    next[group][key] = fingerprint(incoming[group][key])
  }
  return next
}

export function mergePackage(base, current, incoming, next, conflicts, resolved) {
  const merged = structuredClone(current)
  for (const group of groups) {
    const mine = merged[group] ?? {}
    if (!record(mine)) throw Error('package.json 字段格式错误 ' + group)
    for (const key of new Set([...Object.keys(base[group]), ...Object.keys(next[group])])) {
      const prior = own(base[group], key), future = own(next[group], key), local = fingerprint(own(mine, key))
      if (prior === future || local === future) continue
      if (local !== prior) {
        const field = 'package.json#' + group + '.' + key
        if (!resolved.delete(field)) conflicts.push(field)
        continue
      }
      if (future === undefined) delete mine[key]
      else {
        const value = own(incoming[group], key)
        if (fingerprint(value) !== future) throw Error('发行依赖与指纹不一致')
        Object.defineProperty(mine, key, { value, enumerable:true, writable:true, configurable:true })
      }
    }
    if (Object.hasOwn(merged, group) || Object.keys(mine).length) merged[group] = mine
  }
  return merged
}

export function needsLock(pkg, previous, seed) {
  const root = JSON.parse(seed).packages?.['']
  if (!root) throw Error('缺少 npm 锁文件根包信息')
  return root.name !== pkg.name || root.version !== pkg.version ||
    [...packageDeps, 'peerDependenciesMeta', 'engines'].some(group => !isDeepStrictEqual(pkg[group] ?? {}, root[group] ?? {})) ||
    !isDeepStrictEqual(previous?.overrides, pkg.overrides)
}

// 基线限于发行源码。文件名只在发行清单内选择，压缩内容不产生任何文件路径。
const sourceLimit = 1024 * 1024
const totalLimit = 32 * 1024 * 1024
const textSource = bytes => bytes.length <= sourceLimit && isUtf8(bytes) && !bytes.includes(0)
export function sourceBase(bytes) {
  if (textSource(bytes)) return deflateRawSync(bytes).toString('base64')
}
export function readSourceBases(entries, files, allowed) {
  if (!record(entries)) throw Error('项目缺少源码基线')
  const result = new Map()
  let total = 0
  for (const [name, content] of Object.entries(entries)) {
    if (!allowed(name) || typeof content !== 'string' || content.length > 2 * sourceLimit)
      throw Error('无效的源码基线')
    let plain
    try {
      const packed = Buffer.from(content, 'base64')
      if (packed.toString('base64') !== content) throw Error()
      plain = inflateRawSync(packed, { maxOutputLength: sourceLimit })
    } catch { throw Error('源码基线已损坏 ' + name) }
    total += plain.length
    if (total > totalLimit || !textSource(plain) || hash(plain) !== files[name])
      throw Error('源码基线与指纹不符 ' + name)
    result.set(name, plain)
  }
  return result
}

// git merge-file 仅接收内存中已核验的三个内容，项目无需是 Git 仓库。冲突标记不会写回用户文件。
export function mergeSource(base, local, incoming) {
  if (!base || !textSource(local) || !textSource(incoming)) return null
  const dir = mkdtempSync(join(tmpdir(), 'tenon-merge-'))
  try {
    const inputs = { local, base, incoming }
    for (const [name, bytes] of Object.entries(inputs))
      writeFileSync(join(dir, name), bytes.toString().replaceAll('\r\n', '\n'), { mode: 0o600, flag: 'wx' })
    const env = Object.fromEntries(Object.entries(process.env)
      .filter(([key]) => ['PATH','TMP','TEMP','SystemRoot','WINDIR'].some(k => k.toUpperCase() === key.toUpperCase())))
    const result = spawnSync('git', ['merge-file', '--stdout', '--quiet', '--', ...Object.keys(inputs)], {
      cwd: dir, windowsHide: true, maxBuffer: 2 * sourceLimit, timeout: 15_000,
      env: { ...env, GIT_CONFIG_NOSYSTEM:'1', GIT_CONFIG_GLOBAL:join(dir, "empty.gitconfig"), GIT_CEILING_DIRECTORIES:dirname(dir) },
    })
    if (result.status !== 0 || !result.stdout || !textSource(result.stdout)) return null
    return local.includes('\r\n') ? Buffer.from(result.stdout.toString().replaceAll('\n','\r\n')) : result.stdout
  } finally { rmSync(dir, { recursive: true, force: true }) }
}

function npmCommand() {
  // 独立发行的 Node 二进制不一定附带 npm。Windows 的 npm.cmd 只能由 shell 执行，
  // 因此从标准安装目录定位 npm 的 JS 入口，始终以参数数组调用。
  const locations = [dirname(process.execPath), ...(process.env.PATH ?? '').split(delimiter).filter(isAbsolute)]
  const cli = [process.env.npm_execpath, ...locations.map(dir => join(dir, 'node_modules/npm/bin/npm-cli.js'))]
    .find(path => path && isAbsolute(path) && basename(path).toLowerCase() === 'npm-cli.js' && existsSync(path))
  if (cli) {
    const version = JSON.parse(readFileSync(join(dirname(cli), '../package.json'), 'utf8')).version
    // npm 11.6.2 会丢失部分跨平台打包依赖，随后 npm ci 将拒绝它自行生成的锁。
    if (version === '11.6.2') return [process.execPath, cli, 'exec', '--yes', '--ignore-scripts', '--prefer-offline',
      '--no-audit', '--no-fund', '--package=npm@11.19.0', '--', 'npm']
    return [process.execPath, cli]
  }
  if (process.platform === 'win32') throw Error('找不到 npm-cli.js，请检查 npm 安装目录和 PATH')
  return ['npm']
}

// 在一次性目录里让 npm 解析 peer、可选和跨平台依赖。规划失败不触碰项目。
export function lockfile(pkg, seed) {
  const dir = mkdtempSync(join(tmpdir(), 'tenon-lock-'))
  try {
    writeFileSync(join(dir, 'package.json'), pkg)
    writeFileSync(join(dir, 'package-lock.json'), seed)
    const args = ['install','--package-lock-only','--ignore-scripts','--no-audit','--no-fund','--prefer-offline','--fetch-retries=1']
    const command = npmCommand()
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
