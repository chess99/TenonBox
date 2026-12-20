// 发行仓库专用：用固定历史提交实际创建合成数据，然后让当前代码原地升级。
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { getPlatformProxy } from 'wrangler'

const beforeCampaigns = 'e1e8b13ca327320e94084fca59dbbf60c2131fa9'
const data = resolve('.data')
mkdirSync(data, { recursive: true })
const root = mkdtempSync(join(data, 'history-'))
const settings = { TENON_SANDBOX: 'true', APP_URL: 'http://127.0.0.1' }

function client(getApi) {
  let cookie = ''
  async function request(path, body, status = 200) {
    const response = await getApi()(new Request(settings.APP_URL + '/api/' + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { origin: settings.APP_URL, cookie, 'content-type': 'application/json', 'idempotency-key': randomUUID() },
      body: JSON.stringify(body),
    }))
    if (response.headers.has('set-cookie')) cookie = response.headers.get('set-cookie').split(';')[0]
    const payload = await response.json()
    assert.equal(response.status, status, path + ' ' + (payload.error || ''))
    return payload
  }
  return { request, state: () => request('state'), action: (name, arg, status) => request('actions/' + name, arg, status) }
}

const platform = async dir => {
  const load = file => import(pathToFileURL(join(dir, 'src/platform', file)).href)
  const [{ createApi }, { sqliteStore }, { openD1 }] = await Promise.all([load('api.ts'), load('local.ts'), load('db/runtime.ts')])
  return { createApi, sqliteStore, openD1 }
}
async function round(target, oldCode, current) {
  const proxy = target === 'd1' ? await getPlatformProxy({ persist: false, envFiles: [], remoteBindings: false }) : undefined
  let db, api
  async function open(code) {
    await db?.close?.()
    db = proxy ? await code.openD1(proxy.env.DB, 'sandbox') : await code.sqliteStore(join(root, 'sqlite'), 'sandbox')
    api = code.createApi(db, settings)
  }
  const history = async () => {
    const query = 'SELECT id, name, applied_at FROM schema_migrations ORDER BY id'
    if (proxy) return (await proxy.env.DB.prepare(query).all()).results
    const reader = new DatabaseSync(join(root, 'sqlite', 'tenon.sqlite'), { readOnly: true })
    try { return reader.prepare(query).all() } finally { reader.close() }
  }
  const admin = client(() => api), buyer = client(() => api)
  try {
    await open(oldCode)
    const prevHistory = await history()
    assert.equal(prevHistory.length, 3, '固定历史版本应只登记最初三项迁移')
    const account = name => ({ name, email: name + '@example.invalid', password: randomUUID() })
    const a=account('operator'), b=account('reader')
    const { user: operator } = await admin.request('auth/register', a)
    assert.equal(operator.role, 'admin')
    const ref = (await admin.state()).data.referralCode
    const { user: member } = await buyer.request('auth/register', { ...b, ref })
    const { orderId } = await buyer.action('billing.checkout', { planId: 'spark' })
    await buyer.action('billing.pay', { orderId })
    const { codes } = await admin.action('redeem.create', { amount: 9, days: 2, limit: 1, count: 2 })
    await buyer.action('credits.redeem', { code: codes[0] })
    await admin.action('post.publish', { slug: 'history', title: '迁移前', body: '保留这段合成正文。' })
    const previous = (await buyer.state()).data
    assert.equal(previous.balance, 139)
    assert.equal((await admin.state()).data.affiliate.available, 180)

    await open(current)
    const migrated = await history()
    for (const row of prevHistory) assert.deepEqual(migrated.find(newer => newer.id === row.id), row)
    assert.ok(migrated.length > prevHistory.length)
    assert.equal((await buyer.state()).user,null,'旧会话不能穿过认证切换')
    assert.equal((await admin.state()).user,null)
    await buyer.request('auth/login',{email:b.email,password:b.password})
    await admin.request('auth/login',{email:a.email,password:a.password})
    const after = await buyer.state()
    assert.equal(after.user.id, member.id)
    assert.equal((await admin.state()).user.id, operator.id)
    assert.equal(after.data.balance, previous.balance)
    assert.equal(after.data.referralCode, previous.referralCode)
    assert.deepEqual(after.data.orders, previous.orders)
    assert.deepEqual(after.data.ledger, previous.ledger)
    assert.equal((await admin.state()).data.affiliate.available, 180)
    assert.equal((await client(() => api).request('posts/history')).body, '保留这段合成正文。')
    await buyer.action('credits.redeem', { code: codes[0] }, 409)
    await buyer.action('credits.redeem', { code: codes[1] })
    const promo = await admin.action('redeem.create', { campaignName: '新活动', amount: 3, days: 2, limit: 1, count: 2 })
    assert.ok(promo.campaignId)
    await buyer.action('credits.redeem', { code: promo.codes[0] })
    await buyer.action('credits.redeem', { code: promo.codes[1] }, 409)
    await open(current)
    assert.deepEqual(await history(), migrated, '重开不重复迁移')
    assert.equal((await buyer.state()).data.balance, 151)
    await buyer.action('credits.redeem', { code: promo.codes[1] }, 409)
    assert.equal((await buyer.action('billing.order', { orderId })).status, 'paid')
    console.log(target + ': 旧会话作废且原账号重新登录、历史订单/账本、佣金、文章与兑换记录跨版本保留；新活动限领、二次初始化通过')
  } finally {
    try { await db?.close?.() } finally { await proxy?.dispose() }
  }
}

function upgradeStarters() {
  const release = join(root, 'old-release')
  mkdirSync(release)
  const archive = join(root, 'old-cli.tar')
  const beforeRootStart = '6025b9ec7a9d6692a3b84cf77053d09007aa6394'
  execFileSync('git', ['archive', '--format=tar', '--output=' + archive, beforeRootStart], { windowsHide: true })
  execFileSync('tar', ['-xf', archive, '-C', release], { windowsHide: true })
  function cli(cwd, ...args) {
    const p = spawnSync(process.execPath, ['cli/tenonbox.mjs', ...args, '--json'], { cwd, encoding: 'utf8', windowsHide: true })
    assert.ok([0, 2].includes(p.status), p.stderr + p.stdout)
    return JSON.parse(p.stdout)
  }
  for (const [framework, preset] of [['vite', 'minimal'], ['next', 'content'], ['start', 'studio']]) {
    const target = join(root, 'upgrade-' + framework)
    assert.ok(cli(release, 'create', target, '--framework', framework, '--preset', preset, '--brand', 'Local Brand').ok)
    const file = name => join(target, name)
    const own = framework === 'vite' ? 'src/ui/Local.tsx' : 'adapters/' + framework + '/own.ts'
    writeFileSync(file(own), '// owner')
    writeFileSync(file('index.html'), '<title>Owner</title>')
    const upgrade = sub => cli(resolve('.'), 'upgrade', sub, '--dir', target)
    const original = readFileSync(file('.tenonbox.json'), 'utf8')
    const product = readFileSync(file('src/product.json'), 'utf8')
    const plan = upgrade('plan')
    assert.ok(plan.ok && plan.fromFramework === framework && plan.fromFormat === 2, JSON.stringify(plan))
    assert.ok(plan.plan.remove.includes('src/ui/entry.tsx') && !plan.plan.remove.includes('index.html'))
    if (framework !== 'vite') assert.ok(plan.plan.remove.includes('adapters/' + framework + '/package-lock.json'))
    const oldEntry = file('src/ui/entry.tsx'), clean = readFileSync(oldEntry)
    writeFileSync(oldEntry, '// keep mine')
    const rejected = upgrade('apply')
    assert.deepEqual(rejected.plan.conflicts, ['src/ui/entry.tsx'])
    assert.equal(readFileSync(file('.tenonbox.json'), 'utf8'), original)
    assert.equal(existsSync(file('src/router.tsx')), false)
    writeFileSync(oldEntry, clean)
    assert.ok(upgrade('apply').ok && upgrade('verify').ok)
    for (const retired of plan.plan.remove) assert.equal(existsSync(file(retired)), false, retired)
    assert.equal(readFileSync(file(own), 'utf8'), '// owner')
    assert.equal(readFileSync(file('index.html'), 'utf8'), '<title>Owner</title>')
    assert.equal(readFileSync(file('src/product.json'), 'utf8'), product)
    const installed = JSON.parse(readFileSync(file('.tenonbox.json'), 'utf8'))
    assert.equal(installed.format, 3)
    assert.equal(installed.framework, 'start')
    assert.deepEqual(installed.modules, JSON.parse(original).modules)
    assert.deepEqual(upgrade('plan').plan.remove, [])
    console.log('CLI ' + framework + '/' + preset + ': 历史生成项目成功迁移，定制页面、品牌与自建文件保留')
  }
}

try {
  upgradeStarters()
  const archive = join(root, 'baseline.tar')
  // 只导出本仓库指定历史对象的源代码；不切换工作树、下载或执行旧版安装脚本。
  execFileSync('git', ['archive', '--format=tar', '--output=' + archive, beforeCampaigns, 'src', 'package.json'], { windowsHide: true })
  execFileSync('tar', ['-xf', archive, '-C', root], { windowsHide: true })
  const [oldCode, current] = await Promise.all([platform(root), platform(resolve('.'))])
  await round('sqlite', oldCode, current)
  await round('d1', oldCode, current)
} finally {
  assert.equal(dirname(root), data)
  rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}
