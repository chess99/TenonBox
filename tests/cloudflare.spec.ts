import { expect, test, type Page } from '@playwright/test'
import {openFixture, ensureAdmin, fit } from './e2e'

const password = 'Fixture-Owner-Pass-2026'
const accountId = 'a'.repeat(32)
const zoneId = 'c'.repeat(32)
const accounts = [{ id: accountId, name: 'Studio' }]
const settings = '/admin/settings'
const profile = (service: 'email' | 'r2', extra: object = {}) => ({
  service,
  method: 'oauth',
  pending: false,
  locked: false,
  siteFilesLocked: false,
  callback: 'https://site.example.org/api/admin/cloudflare-' + service + '/callback',
  ...extra,
})
type Payload = { action: string; service: string; [key: string]: unknown }
type Reply = { json: object; status?: number }

// 登录和角色来自本地沙盒。模拟站点所有者的配置与连接接口，不向 Cloudflare 发送任何请求。
async function prepare(page: Page, baseURL: string | undefined, profiles: object, respond: (body: Payload) => Reply) {
  await ensureAdmin(page.request, baseURL, page.context())
  await page.route('https://**/*', (route) => route.abort('blockedbyclient'))
  await page.route('**/api/session?*', async (route) => {
    const response = await route.fetch()
    const state = await response.json()
    expect(state.user?.role).toBe('admin')
    await route.fulfill({
      response,
      json: { ...state, sandbox: false, admin: { ...state.admin, settings: { cloudflare: true, fields: [] } } },
    })
  })
  await page.route('**/api/admin/cloudflare', async (route) => {
    const req = route.request()
    if (req.method() === 'GET') return route.fulfill({ json: profiles })
    expect(req.method()).toBe('POST')
    expect(await req.headerValue('idempotency-key')).toBeTruthy()
    await route.fulfill(respond(req.postDataJSON()))
  })
}

async function choose(page: Page, label: string, option: string) {
  await page.getByRole('dialog').getByRole('combobox', { name: label, exact: true }).click()
  await page.getByRole('option', { name: option, exact: true }).click()
}

test('Cloudflare Email 授权、回调、多账户选域、重试、测试发信和撤销', async ({ page, baseURL }) => {
  const profiles = { email: profile('email'), r2: profile('r2', { locked: true }) }
  const sender = 'Studio <hello@updates.example.org>'
  const trace: string[] = []
  let lookups = 0,
    attempts = 0
  const selected = { id: zoneId, name: 'example.org' }
  await prepare(page, baseURL, profiles, (body) => {
    expect(body.service).toBe('email')
    if (body.action === 'options') {
      if (++lookups === 1) return { status: 503, json: { error: 'Could not load accounts.' } }
      const choices = { accounts: [...accounts, { id: 'b'.repeat(32), name: 'Another account' }] }
      if (!body.accountId) return { json: choices }
      expect(body.accountId).toBe(accountId)
      const zones = [selected, { id: 'd'.repeat(32), name: 'example.net' }]
      if (!body.zoneId) return { json: { ...choices, zones } }
      expect(body.zoneId).toBe(zoneId)
      return { json: { ...choices, zones, senders: ++attempts === 1 ? [] : ['example.org', 'updates.example.org'] } }
    }
    trace.push(body.action)
    if (body.action === 'start') {
      expect(body).toEqual({ action: 'start', service: 'email', password })
      profiles.email = profile('email', { pending: true })
      return { json: { url: baseURL + settings + '?cloudflare=email&outcome=select' } }
    }
    if (body.action === 'finish') {
      expect(body).toEqual({ action: 'finish', service: 'email', accountId, zoneId, sender_email: sender })
      profiles.email = profile('email', {
        connection: { from: sender, method: 'oauth', version: 'mail-v1', createdAt: Date.now() },
      })
    } else {
      expect(body).toEqual({ action: body.action, service: 'email', version: 'mail-v1', password })
      if (body.action === 'disconnect') profiles.email = profile('email')
    }
    return { json: { ok: true, revoked: true } }
  })
  await openFixture(page, settings)
  const card = page.getByRole('region', { name: 'Cloudflare Email' })
  const modal = page.getByRole('dialog')
  const storage = page.getByRole('region', { name: 'Cloudflare R2' })
  await expect(card).toBeVisible()
  await expect(storage).toBeVisible()
  await expect(storage.getByRole('button')).toHaveCount(0)
  const [left, right] = await Promise.all([card.boundingBox(), storage.boundingBox()])
  expect(left && right && right.x >= left.x + left.width && Math.abs(left.y - right.y) < 2).toBeTruthy()
  await card.getByRole('button', { name: 'Authorize' }).click()
  await modal.getByLabel('Account password').fill(password)
  await modal.getByRole('button', { name: 'Authorize' }).click()
  // The provider returns by a full navigation. Re-enter with the mocked account configuration.
  await expect(page).toHaveURL(settings + '?cloudflare=email&outcome=select')
  await openFixture(page, settings + '?cloudflare=email&outcome=select')
  await expect(modal).toContainText('Could not load accounts.')
  await modal.getByRole('button', { name: 'Retry' }).click()
  const confirm = modal.getByRole('button', { name: 'Confirm connection' })
  await expect(confirm).toBeDisabled()
  await choose(page, 'Cloudflare account', 'Studio')
  await choose(page, 'Zone', 'example.org')
  await expect(modal).toContainText('No sending domain is enabled.')
  await expect(confirm).toBeDisabled()
  await modal.getByRole('button', { name: 'Reload' }).click()
  await choose(page, 'Sending domain', 'updates.example.org')
  await expect(modal.getByLabel('Sender', { exact: true })).toHaveValue('noreply@updates.example.org')
  await modal.getByLabel('Sender', { exact: true }).fill(sender)
  await confirm.click()
  await expect(card).toContainText(sender)
  await expect(card).toContainText('Connection saved.')
  await card.getByRole('button', { name: 'Send test email' }).click()
  await expect(modal).toContainText('verified site owner')
  await expect(modal.locator('form input')).toHaveCount(1)
  await expect(modal.locator('form input')).toHaveAttribute('type', 'password')
  await modal.getByLabel('Account password').fill(password)
  await modal.getByRole('button', { name: 'Send test email' }).click()
  await expect(card).toContainText('The provider accepted the test email.')
  await card.getByRole('button', { name: 'Disconnect' }).click()
  await expect(modal).toContainText('password resets')
  await modal.getByLabel('Account password').fill(password)
  await modal.getByRole('button', { name: 'Disconnect' }).click()
  await expect(card).toContainText('Not connected')
  await expect(card).toContainText('authorization revoked.')
  expect(trace).toEqual(['start', 'finish', 'test', 'disconnect'])
})

test('手机暗色 R2 回调区分公开桶和私有桶，新建、站点文件、测试读写及断开', async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 360, height: 780 })
  await page.addInitScript(() => localStorage.setItem('theme', 'dark'))
  const profiles = { email: profile('email'), r2: profile('r2', { pending: true }) }
  const actions: string[] = []
  await prepare(page, baseURL, profiles, (body) => {
    expect(body.service).toBe('r2')
    if (body.action === 'options') {
      if (!body.accountId) return { json: { accounts } }
      expect(body.accountId).toBe(accountId)
      return {
        json: {
          accounts,
          buckets: ['open-bucket', 'private-bucket'],
          domains: body.bucket_name === 'open-bucket' ? ['media.example.org'] : [],
        },
      }
    }
    actions.push(body.action)
    if (body.action === 'finish') {
      expect(body).toEqual({
        service: 'r2',
        action: 'finish',
        accountId,
        bucket_name: 'new-studio',
        create: true,
        siteFiles: true,
        upload_path: 'images/site',
      })
      profiles.r2 = profile('r2', {
        connection: {
          method: 'oauth',
          version: 'r2-v1',
          createdAt: Date.now(),
          bucket: 'new-studio',
          prefix: 'images/site',
          siteFiles: true,
        },
      })
    } else {
      expect(body).toEqual({ service: 'r2', action: body.action, version: 'r2-v1', password })
      if (body.action === 'disconnect') profiles.r2 = profile('r2')
    }
    return { json: { ok: true, revoked: false } }
  })
  await openFixture(page, '/zh' + settings + '?cloudflare=r2&outcome=select')
  const card = page.getByRole('region', { name: 'Cloudflare R2' })
  const modal = page.getByRole('dialog')
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await choose(page, '存储桶', 'open-bucket')
  await expect(modal).toContainText('这个桶已开放公网访问')
  await expect(modal.getByRole('combobox', { name: '公开域名' })).toContainText('media.example.org')
  await expect(modal.getByRole('checkbox')).toHaveCount(0)
  await choose(page, '存储桶', 'private-bucket')
  await expect(modal.getByRole('checkbox')).toBeVisible()
  await expect(modal.getByRole('combobox', { name: '公开域名' })).toHaveCount(0)
  await choose(page, '存储桶', '新建私有存储桶')
  await expect(modal).toContainText('可能产生费用')
  await modal.getByLabel('新存储桶名称').fill('new-studio')
  await modal.getByLabel('上传目录').fill('images/site')
  await modal.getByRole('checkbox').check()
  await fit(page)
  await modal.getByRole('button', { name: '创建并连接' }).click()
  await expect(card).toContainText('new-studio/images/site')
  await expect(card).toContainText('包含站点文件')
  await fit(page)
  await card.getByRole('button', { name: '测试读写' }).click()
  await modal.getByLabel('账户密码').fill(password)
  await modal.getByRole('button', { name: '测试读写' }).click()
  await expect(card).toContainText('测试文件已写入、读回并清理。')
  await card.getByRole('button', { name: '断开连接' }).click()
  await expect(modal).toContainText('已有文件不会删除')
  await modal.getByLabel('账户密码').fill(password)
  await modal.getByRole('button', { name: '断开连接' }).click()
  await expect(card).toContainText('未连接')
  await expect(card).toContainText('请在 Cloudflare 检查并撤销')
  expect(actions).toEqual(['finish', 'test', 'disconnect'])
})

test('无 OAuth 时手动设置发件人与 R2，密码错误可重试，密钥不回显或进入本地存储', async ({ page, baseURL }) => {
  const sender = 'Demo <noreply@example.org>'
  const token = 'test-email-token'
  const endpoint = 'https://' + accountId + '.r2.cloudflarestorage.com'
  const access = 'key_for_fixture',
    secret = 'test-secret-for-fixture'
  const profiles = {
    email: profile('email', { method: undefined, sender }),
    r2: profile('r2', { method: undefined }),
  }
  let attempts = 0
  await prepare(page, baseURL, profiles, (body) => {
    expect(body.action).toBe('manual')
    const connection = { method: 'manual', createdAt: Date.now(), version: 'v1' }
    if (body.service === 'email') {
      expect(body).toEqual({
        service: 'email',
        action: 'manual',
        account_id: accountId,
        sender_email: sender,
        api_token: token,
        password: attempts ? password : 'Bad-password',
      })
      if (!attempts++) return { status: 403, json: { error: 'Check the account password.' } }
      profiles.email = profile('email', { method: undefined, sender, connection: { ...connection, from: sender } })
    } else {
      expect(body).toEqual({
        service: 'r2',
        action: 'manual',
        endpoint,
        bucket_name: 'demo-media',
        upload_path: 'uploads',
        domain: '',
        access_key: access,
        secret_key: secret,
        password,
      })
      profiles.r2 = profile('r2', {
        method: undefined,
        connection: { ...connection, bucket: 'demo-media', prefix: 'uploads' },
      })
    }
    return { json: { ok: true } }
  })
  await openFixture(page, settings)
  const email = page.getByRole('region', { name: 'Cloudflare Email' })
  const r2 = page.getByRole('region', { name: 'Cloudflare R2' })
  const modal = page.getByRole('dialog')
  await email.getByText('Enable OAuth connections').click()
  await expect(email).toContainText('/api/admin/cloudflare-email/callback')
  await expect(email.getByRole('button', { name: 'Authorize' })).toHaveCount(0)
  await email.getByRole('button', { name: 'Set up manually' }).click()
  await modal.getByLabel('Account ID').fill(accountId)
  await expect(modal.getByLabel('Sender', { exact: true })).toHaveValue(sender)
  await expect(modal.getByLabel('Sender', { exact: true })).not.toBeEditable()
  const credential = modal.getByLabel('Email API token')
  await expect(credential).toHaveAttribute('type', 'password')
  await credential.fill(token)
  await modal.getByLabel('Account password').fill('Bad-password')
  await modal.getByRole('button', { name: 'Save connection' }).click()
  await expect(modal.getByRole('alert')).toContainText('Check the account password.')
  await modal.getByLabel('Account password').fill(password)
  await modal.getByRole('button', { name: 'Save connection' }).click()
  await expect(email).toContainText(sender)
  await email.getByRole('button', { name: 'Set up manually' }).click()
  await expect(credential).toHaveValue('')
  await expect(modal.getByLabel('Account password')).toHaveValue('')
  await page.keyboard.press('Escape')
  await r2.getByRole('button', { name: 'Set up manually' }).click()
  await modal.getByLabel('R2 S3 endpoint').fill(endpoint)
  await modal.getByLabel('Bucket', { exact: true }).fill('demo-media')
  for (const [label, value] of [
    ['Access Key ID', access],
    ['Secret Access Key', secret],
    ['Account password', password],
  ]) {
    await expect(modal.getByLabel(label)).toHaveAttribute('type', 'password')
    await modal.getByLabel(label).fill(value)
  }
  await modal.getByRole('button', { name: 'Save connection' }).click()
  await expect(r2).toContainText('demo-media/uploads')
  await expect(modal).toHaveCount(0)
  expect(attempts).toBe(2)
  const visible = await page.evaluate(() =>
    JSON.stringify([location.href, localStorage, sessionStorage, document.body.innerHTML]),
  )
  for (const key of [token, access, secret, password]) expect(visible).not.toContain(key)
})

test('重新授权可取消，保留旧连接，授权拒绝和过期时允许重试', async ({ page, baseURL }) => {
  const from = 'support@example.org'
  const connection = { from, method: 'oauth', version: 'existing', createdAt: Date.now() }
  const profiles = { email: profile('email', { pending: true, connection }), r2: profile('r2', { locked: true }) }
  const actions: string[] = []
  await prepare(page, baseURL, profiles, (body) => {
    actions.push(body.action)
    expect(body).toEqual({ service: 'email', action: 'cancel', version: 'existing' })
    profiles.email = profile('email', { connection })
    return { json: { ok: true, revoked: true } }
  })
  await openFixture(page, settings)
  const email = page.getByRole('region', { name: 'Cloudflare Email' })
  const modal = page.getByRole('dialog')
  await email.getByRole('button', { name: 'Cancel authorization' }).click()
  await expect(modal).toContainText('keep your existing connection')
  await modal.getByRole('button', { name: 'Cancel authorization' }).click()
  await expect(email.getByRole('button', { name: 'Reconnect' })).toBeEnabled()
  await expect(email).toContainText(from)
  await expect(email).toContainText('Authorization canceled. Your existing connection is unchanged.')
  for (const [outcome, expected] of [
    ['denied', 'Authorization canceled.'],
    ['expired', 'The authorization session expired.'],
  ]) {
    await openFixture(page, settings + '?cloudflare=email&outcome=' + outcome)
    await expect(email).toContainText(expected)
    await expect(email).toContainText(from)
    await email.getByRole('button', { name: 'Reconnect' }).click()
    await expect(modal).toContainText('Saving replaces this connection.')
    await page.keyboard.press('Escape')
  }
  expect(actions).toEqual(['cancel'])
})

test('R2 授权中转显示服务来源，返回后只展示已连接的桶与目录', async ({ page, baseURL }) => {
  const broker = 'https://connect.example.org'
  const profiles = { email: profile('email', { locked: true }), r2: profile('r2', { method: 'broker', broker }) }
  let starts = 0
  await prepare(page, baseURL, profiles, (body) => {
    starts++
    expect(body).toEqual({ service: 'r2', action: 'start', password })
    profiles.r2 = profile('r2', {
      method: 'broker',
      broker,
      connection: {
        version: 'brokered-v1',
        method: 'broker',
        createdAt: Date.now(),
        bucket: 'assets',
        prefix: 'media',
      },
    })
    return { json: { url: baseURL + settings + '?cloudflare=r2&outcome=connected' } }
  })
  await openFixture(page, settings)
  const card = page.getByRole('region', { name: 'Cloudflare R2' })
  const modal = page.getByRole('dialog')
  await card.getByRole('button', { name: 'Authorize' }).click()
  await expect(modal).toContainText(broker)
  await modal.getByLabel('Account password').fill(password)
  await modal.getByRole('button', { name: 'Authorize' }).click()
  // The provider returns by a full navigation. Re-enter with the mocked account configuration.
  await expect(page).toHaveURL(settings + '?cloudflare=r2&outcome=connected')
  await openFixture(page, settings + '?cloudflare=r2&outcome=connected')
  await expect(card).toContainText('Brokered OAuth')
  await expect(card).toContainText('assets/media')
  await expect(card).toContainText('Connected. You can now test this connection.')
  await expect(modal).toHaveCount(0)
  expect(starts).toBe(1)
})

test('部署固定发件地址时优先选用匹配的子域，更换到不匹配域名禁止保存', async ({ page, baseURL }) => {
  const sender = 'Team <hello@notify.example.org>'
  const profiles = { email: profile('email', { pending: true, sender }), r2: profile('r2') }
  await prepare(page, baseURL, profiles, (body) => {
    expect(body.action).toBe('options')
    if (!body.accountId) return { json: { accounts } }
    const zones = [{ id: zoneId, name: 'example.org' }]
    return { json: { accounts, zones, ...(body.zoneId ? { senders: ['example.org', 'notify.example.org'] } : {}) } }
  })
  await openFixture(page, settings + '?cloudflare=email&outcome=select')
  const modal = page.getByRole('dialog')
  const confirm = modal.getByRole('button', { name: 'Confirm connection' })
  await expect(modal.getByRole('combobox', { name: 'Sending domain' })).toContainText('notify.example.org')
  await expect(modal.getByLabel('Sender', { exact: true })).not.toBeEditable()
  await expect(confirm).toBeEnabled()
  await choose(page, 'Sending domain', 'example.org')
  await expect(modal.getByRole('alert')).toContainText('matching the deployed sender')
  await expect(confirm).toBeDisabled()
  await choose(page, 'Sending domain', 'notify.example.org')
  await expect(confirm).toBeEnabled()
})
