#!/usr/bin/env node
import { createHash, randomUUID } from 'node:crypto'
import { lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, parse, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { allowed } from './files.mjs'
import { providers } from '../src/providers/types.ts'

const presets = {
  minimal: ['/docs', []],
  saas: ['/pricing', ['billing', 'support', 'affiliate', 'agents']],
  studio: ['/', ['ai', 'billing', 'content', 'showcase', 'affiliate', 'support', 'agents']],
  content: ['/blog', ['content', 'showcase', 'billing', 'support']],
  api: ['/docs', ['billing', 'agents', 'support']],
}
const dependent = ['ai', 'showcase', 'affiliate']
const localConfig = 'src/product.json'
const manifest = '.tenonbox.json'
const json = value => Buffer.from(JSON.stringify(value, null, 2) + '\n')
const hash = data => data && createHash('sha256').update(data).digest('hex')
const fail = message => { throw new Error(message) }
const stat = file => lstatSync(file, { throwIfNoEntry: false })

function safe(file) {
  const root = parse(file).root
  let current = root
  for (const part of file.slice(root.length).split(sep)) {
    current = join(current, part)
    const info = stat(current)
    if (info?.isSymbolicLink()) fail('路径包含符号链接或目录联接 ' + current)
    if (!info) break
  }
  return file
}

function read(root, name) {
  const path = safe(join(root, name))
  const info = stat(path)
  if (!info) return null
  if (!info.isFile() || info.nlink > 1) fail('仅允许独立常规文件 ' + name)
  return readFileSync(path)
}

function put(root, name, value, before) {
  if (hash(read(root, name)) !== hash(before)) fail('文件在检查后发生变化 ' + name)
  const path = safe(join(root, name))
  mkdirSync(dirname(path), { recursive: true })
  if (before === null) return writeFileSync(path, value, { flag: 'wx' })
  const tmp = path + '.' + randomUUID() + '.tmp'
  writeFileSync(tmp, value, { flag: 'wx' })
  try {
    if (hash(read(root, name)) !== hash(before)) fail('文件在检查后发生变化 ' + name)
    renameSync(tmp, path)
  } finally { if (stat(tmp)) unlinkSync(tmp) }
}

function sourceFiles(root, framework) {
  const data = new Map()
  for (const name of allowed) {
    const adapter = name.startsWith('adapters/') ? name.split('/')[1] : null
    if (adapter && adapter !== framework && !(adapter === 'shared' && framework !== 'vite')) continue
    const input = read(root, name)
    if (input === null && adapter) fail('发行源缺少适配器文件 ' + name)
    if (input === null) continue
    if (name === 'wrangler.jsonc') {
      const settings = JSON.parse(input.toString())
      if (settings.vars || settings.env || !settings.d1_databases?.length) fail('请使用未配置私有变量的正式发行源')
      settings.d1_databases[0].database_id = '00000000-0000-0000-0000-000000000000'
      data.set(name, json(settings))
    } else data.set(name, input)
  }
  for (const name of ['package.json', 'package-lock.json', localConfig, 'src/platform/api.ts', 'src/ui/main.tsx', 'src/domain/index.ts', 'cli/tenonbox.mjs']) {
    if (!data.has(name)) fail('发行源缺少必要文件 ' + name)
  }
  if (JSON.parse(data.get('package.json')).name !== 'tenonbox') fail('无法识别发行源')
  // 生成前检查常见的误提交密钥。品牌配置和数据库绑定不从源项目复用。
  for (const [name, content] of data) {
    if (/-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----|(?:sk_live_|sk-proj-|ghp_)[a-zA-Z0-9_-]{20,}/.test(content.toString()))
      fail('文件疑似含有私密凭据 ' + name)
  }
  return data
}

function validate(config) {
  if (!config || !Array.isArray(config.features) || !Object.hasOwn(presets, config.preset) ||
    config.features.some(k => !presets.studio[1].includes(k))) fail('产品预设或模块无效')
  if (!config.brand || typeof config.brand !== 'string' || typeof config.brandZh !== 'string') fail('请填写产品品牌')
  if (dependent.some(v => config.features.includes(v)) && !config.features.includes('billing')) fail('依赖计费模块，请先移除 ai、showcase、affiliate')
}

function changeFeatures(config, action, names) {
  validate(config)
  if (!names.length || names.some(k => !presets.studio[1].includes(k))) fail('请选择功能 ' + presets.studio[1].join(', '))
  const features = new Set(config.features)
  for (const key of names) {
    if (action === 'remove') features.delete(key)
    else {
      if (dependent.includes(key)) features.add('billing')
      features.add(key)
    }
  }
  config.features = [...features]
  validate(config)
  const homeModules = { '/': 'ai', '/blog': 'content', '/pricing': 'billing' }
  if (Object.hasOwn(homeModules, config.home) && !features.has(homeModules[config.home])) config.home = '/docs'
  return config
}

function doctor(root, production) {
  const env = process.env
  const checks = []
  const check = (name, ok, note) => checks.push({ name, ok: !!ok, ...(note && { note }) })
  const [major, minor] = process.versions.node.split('.').map(Number)
  check('Node.js 24.12+', major > 24 || major === 24 && minor >= 12)
  check('依赖锁文件', read(root, 'package-lock.json'))
  check('已安装开发依赖', stat(join(root, 'node_modules/vite/package.json')))
  const config = JSON.parse(read(root, localConfig))
  validate(config)
  check('产品功能依赖', true)
  if (production) {
    check('关闭本地沙盒', env.TENON_SANDBOX !== 'true')
    check('HTTPS 公开地址 APP_URL', URL.canParse(env.APP_URL) && new URL(env.APP_URL).protocol === 'https:')
    check('管理员邮箱 ADMIN_EMAIL', /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(env.ADMIN_EMAIL ?? ''))
    const managed = env.TENON_SETTINGS_ENABLED === 'true'
    check('凭据管理开关', [undefined, 'true', 'false'].includes(env.TENON_SETTINGS_ENABLED))
    if (managed) check('凭据主密钥格式', /^[0-9a-f]{64}$/i.test(env.TENON_SETTINGS_KEY ?? ''),
      '未读取数据库或验证主密钥能否解密已有凭据')
    const serviceCheck = (name, ok) => check(name, ok, !ok && managed ? '环境配置不完整，数据库中的凭据尚未验证' : undefined)
    serviceCheck('邮件发送配置', env.RESEND_API_KEY && env.EMAIL_FROM)
    const connection = env.DATABASE_URL ?? env.TURSO_DATABASE_URL
    if (connection) {
      const url = URL.canParse(connection) ? new URL(connection) : null
      const libsql = url && ['libsql:', 'https:', 'http:'].includes(url.protocol)
      if (libsql) {
        const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
        check('libSQL 地址和授权', url.hostname && !url.username && !url.password && !url.search && !url.hash &&
          ['', '/'].includes(url.pathname) && (local || url.protocol !== 'http:' && env.TURSO_AUTH_TOKEN))
      } else {
        check('数据库连接串', url && ['postgres:', 'postgresql:', 'mysql:'].includes(url.protocol) &&
          url.hostname && url.pathname.length > 1 && (url.protocol !== 'mysql:' || !url.search && !url.hash))
      }
    } else {
      const cfg = read(root, 'wrangler.jsonc')?.toString() ?? ''
      const id = cfg.match(/"database_id"\s*:\s*"([\da-f-]{36})"/i)?.[1]
      check('持久化配置', env.TENON_DATA_DIR && env.TENON_DATA_DIR !== ':memory:' ||
        id && id !== '00000000-0000-0000-0000-000000000000')
    }
    const services = providers(env)
    if (config.features.includes('billing')) {
      check('关闭支付测试模式', env.PAYMENT_TEST_MODE !== 'true')
      serviceCheck('收款与回调凭据', services.payments.length > 0)
    }
    if (config.features.includes('ai')) {
      serviceCheck('模型服务凭据', services.models.length || services.replicate.length || services.imageProviders?.length)
    }
  }
  return { ok: checks.every(v => v.ok), checks }
}

function run(argv) {
  const opts = {}
  const args = []
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i]
    if (['--json', '--dry-run', '--production'].includes(key)) opts[key] = true
    else if (['--source', '--dir', '--preset', '--framework'].includes(key)) {
      const value = argv[++i]
      if (!value || value.startsWith('--')) fail('参数缺少值 ' + key)
      opts[key] = value
    } else if (key.startsWith('-') && key !== '--help') fail('未知选项 ' + key)
    else args.push(key)
  }
  const [command, ...values] = args
  if (!command || command === '--help') return {
    ok: true, usage: 'node cli/tenonbox.mjs create <目录> --preset ' + Object.keys(presets).join('|'),
    commands: ['doctor [--production]', 'add <功能...>', 'remove <功能...>', 'check --source <发行源>', 'update --source <发行源> [--dry-run]'],
    options: ['--dir <目标项目>', '--framework vite|next|start', '--json', '--dry-run'],
  }
  const create = command === 'create'
  if (create && (values.length !== 1 || opts['--dir'])) fail('请提供单一生成目录')
  const root = safe(resolve(create ? values[0] : opts['--dir'] || '.'))
  const dryRun = !!opts['--dry-run'] || command === 'check'
  if (command === 'doctor') return doctor(root, opts['--production'])
  if (command === 'add' || command === 'remove') {
    const before = read(root, localConfig)
    const config = changeFeatures(JSON.parse(before), command, values)
    if (!dryRun) put(root, localConfig, json(config), before)
    return { ok: true, dryRun, config }
  }
  if (!['create', 'check', 'update'].includes(command)) fail('未知命令 ' + command)
  if (!create && values.length) fail('请使用 --dir 和 --source 指定路径')
  if (create && stat(root) && readdirSync(root).length) fail('请使用空目录')
  const source = safe(resolve(opts['--source'] || fileURLToPath(new URL('..', import.meta.url))))
  if (source === root) fail('请通过 --source 指定另一份可信发行源')
  const original = read(root, manifest)
  const old = original && JSON.parse(original)
  if (!create && (old?.format !== 1 || !old.files)) fail('目标项目缺少有效的 .tenonbox.json 指纹清单')
  const framework = opts['--framework'] || old?.framework || 'vite'
  if (!['vite', 'next', 'start'].includes(framework)) fail('仅支持 vite、next 或 start')
  if (old?.framework && old.framework !== 'vite' && framework !== old.framework) fail('升级不会自动切换已有框架适配器')
  const data = sourceFiles(source, framework)
  const version = JSON.parse(data.get('package.json')).version
  if (create) {
    const preset = opts['--preset'] || 'studio'
    if (!Object.hasOwn(presets, preset)) fail('未知产品预设 ' + preset)
    const [home, features] = presets[preset]
    data.set(localConfig, json({ brand: 'TenonBox', brandZh: '榫盒', preset, home, features }))
  } else data.delete(localConfig)
  const files = {}
  const plan = { add: [], replace: [], preserve: [], conflicts: [] }
  const writes = []
  for (const [name, incoming] of data) {
    const before = read(root, name)
    const current = hash(before)
    const baseline = old?.files[name]
    const next = hash(incoming)
    if (name !== localConfig) files[name] = next
    if (current === next) continue
    if (!current && !baseline) plan.add.push(name)
    else if (current === baseline) plan.replace.push(name)
    else if (baseline === next) { plan.preserve.push(name); continue }
    else { plan.conflicts.push(name); continue }
    writes.push([name, incoming, before])
  }
  const ok = plan.conflicts.length === 0
  if (!dryRun && ok) {
    for (const args of writes) put(root, ...args)
    put(root, manifest, json({ format: 1, version, framework, files }), original)
  }
  return { ok, command, root, version, framework, dryRun, plan }
}

try {
  const result = run(process.argv.slice(2))
  console.log(JSON.stringify(result, null, process.argv.includes('--json') ? undefined : 2))
  if (!result.ok) process.exitCode = 2
} catch (error) {
  const message = error instanceof SyntaxError ? '配置文件不是有效 JSON' : error.message
  console.log(JSON.stringify({ ok: false, error: message }))
  process.exitCode = 1
}
