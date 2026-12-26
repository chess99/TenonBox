import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import {
  cloudflareBucketDomains,
  cloudflareR2Request,
  createCloudflareBucket,
  listCloudflareAccounts,
  listCloudflareBuckets,
  listCloudflareSenders,
  listCloudflareZones,
} from './resources.ts'
import { HttpError } from '../../../platform/storage.ts'
import { accountMail, sendMail } from '../../../platform/account-mail.ts'

const account = 'a'.repeat(32),
  zone = 'b'.repeat(32),
  token = 'synthetic-access'
const prefix = '/client/v4/accounts/' + account
const ok = (result: unknown, result_info?: object) => Response.json({ success: true, result, result_info })

function intercept(t: TestContext, reply: (url: URL, init: RequestInit) => Response, credential = token) {
  return t.mock.method(globalThis, 'fetch', async (input: string, init: RequestInit) => {
    const url = new URL(input)
    assert.equal(url.origin, 'https://api.cloudflare.com')
    assert.ok(url.pathname.startsWith('/client/v4/'))
    assert.equal(init.redirect, 'error')
    assert.ok(init.signal)
    assert.equal(new Headers(init.headers).get('authorization'), 'Bearer ' + credential)
    return reply(url, init)
  })
}

test('Cloudflare 账户和域名按页获取，不回传无关账号信息，仅列出已启用的具体发信域', async (t) => {
  const other = 'c'.repeat(32)
  let wrong = false
  intercept(t, (url, init) => {
    assert.equal(init.method, 'GET')
    if (url.pathname === '/client/v4/accounts') {
      const page = Number(url.searchParams.get('page'))
      return ok([{ id: page === 1 ? account : other, name: 'Team ' + page, billing_profile: 'private' }], {
        page,
        total_pages: 2,
      })
    }
    if (url.pathname === '/client/v4/zones') {
      assert.equal(url.searchParams.get('account.id'), account)
      assert.equal(url.searchParams.get('status'), 'active')
      return ok([
        { id: zone, name: 'example.org', account: { id: wrong ? other : account }, status: 'active' },
        { id: other, name: 'example.test', account: { id: account }, status: 'pending' },
      ])
    }
    assert.equal(url.pathname, '/client/v4/zones/' + zone + '/email/sending/subdomains')
    return ok([
      { enabled: true, name: 'example.org' },
      { enabled: true, name: 'Mail.example.org' },
      { enabled: true, name: '*.example.org' },
      { enabled: false, name: 'disabled.example.org' },
    ])
  })
  assert.deepEqual(await listCloudflareAccounts(token), [
    { id: account, name: 'Team 1' },
    { id: other, name: 'Team 2' },
  ])
  assert.deepEqual(await listCloudflareZones(token, account), [{ id: zone, name: 'example.org' }])
  assert.deepEqual(await listCloudflareSenders(token, zone), ['example.org', 'mail.example.org'])
  wrong = true
  await assert.rejects(listCloudflareZones(token, account), /无法核实/)
})

test('R2 列表按游标翻页，拒绝循环，创建重名桶时不复用，核对默认和自定义公开入口', async (t) => {
  let duplicate = false,
    loop = false,
    invalid = false
  const cursor = 'abc+/='
  intercept(t, (url, init) => {
    const base = prefix + '/r2/buckets'
    if (url.pathname === base + '/one/domains/custom')
      return ok({
        domains: [
          { domain: 'files.example.org', enabled: true, status: { ssl: 'pending' } },
          { domain: 'old.example.org', enabled: false },
        ],
      })
    if (url.pathname === base + '/one/domains/managed')
      return ok(invalid ? {} : { domain: 'sample.r2.dev', enabled: true })
    assert.equal(url.pathname, base)
    if (init.method === 'POST') {
      assert.deepEqual(JSON.parse(String(init.body)), { name: 'new-bucket' })
      if (duplicate) return Response.json({ success: false, errors: [{ message: token }] }, { status: 409 })
      return ok({ name: 'new-bucket', jurisdiction: 'default' })
    }
    if (url.searchParams.has('cursor')) {
      assert.equal(url.searchParams.get('cursor'), cursor)
      return ok(
        { buckets: [{ name: 'two' }, { name: 'restricted', jurisdiction: 'eu' }] },
        loop ? { cursor } : undefined,
      )
    }
    return ok({ buckets: [{ name: 'one', jurisdiction: 'default' }] }, { cursor })
  })
  assert.deepEqual(await listCloudflareBuckets(token, account), ['one', 'two'])
  loop = true
  await assert.rejects(listCloudflareBuckets(token, account), /无法核实/)
  await createCloudflareBucket(token, account, 'new-bucket')
  duplicate = true
  await assert.rejects(createCloudflareBucket(token, account, 'new-bucket'), { status: 409, message: /存储桶已存在/ })
  assert.deepEqual(await cloudflareBucketDomains(token, account, 'one'), ['files.example.org', 'sample.r2.dev'])
  invalid = true
  await assert.rejects(cloudflareBucketDomains(token, account, 'one'), /无法核实/)
})

test('R2 数据读写仅限选定账号和桶，保留二进制与 MIME，核对写入回执，错误正文不透传', async (t) => {
  const key = 'tenant/图 ?#1.png',
    data = new Uint8Array([0, 1, 255])
  let exists = false,
    wrong = false
  intercept(t, (url, init) => {
    assert.equal(url.pathname, prefix + '/r2/buckets/one/objects/' + encodeURIComponent(key))
    assert.equal(url.search, '')
    assert.equal(url.hash, '')
    if (init.method === 'PUT') {
      assert.equal(new Headers(init.headers).get('content-type'), 'image/png')
      assert.deepEqual(init.body, data)
      exists = true
      return ok({ key: wrong ? 'other' : key })
    }
    if (init.method === 'DELETE') {
      exists = false
      return new Response(null, { status: 204 })
    }
    assert.equal(init.method, 'GET')
    return exists ? new Response(data) : new Response(token, { status: 404 })
  })
  const put = () => cloudflareR2Request(token, account, 'one', key, 'PUT', data, 'image/png')
  const get = () => cloudflareR2Request(token, account, 'one', key, 'GET')
  assert.ok((await put()).ok)
  assert.deepEqual(new Uint8Array(await (await get()).arrayBuffer()), data)
  assert.ok((await cloudflareR2Request(token, account, 'one', key, 'DELETE')).ok)
  const missing = await get()
  assert.equal(missing.status, 404)
  assert.equal(await missing.text(), '')
  wrong = true
  await assert.rejects(put(), /无法核实/)
})

test('Cloudflare 拒绝无效路径、凭据及来源，服务错误不泄露上游响应', async (t) => {
  let status = 200
  const mock = intercept(t, () => {
    if (!status) throw new Error('Network ' + token)
    return Response.json({ success: false, errors: [{ message: token }] }, { status })
  })
  for (const key of ['', 'a/../b', './id', '/root', 'x\\y', 'a//b', 'a\u0000b', '机'.repeat(350)]) {
    await assert.rejects(cloudflareR2Request(token, account, 'one', key, 'GET'), { status: 400 })
  }
  for (const name of ['ab', 'Bad', '../abc', 'one/objects', 'x.y', 'bucket?delete', 'a'.repeat(64)]) {
    await assert.rejects(createCloudflareBucket(token, account, name), { status: 400 })
  }
  await assert.rejects(listCloudflareAccounts('bad\nheader'), { status: 400 })
  await assert.rejects(listCloudflareBuckets(token, account + '/zones'), { status: 400 })
  await assert.rejects(listCloudflareSenders(token, '../zones'), { status: 400 })
  assert.equal(mock.mock.callCount(), 0)
  for (status of [200, 401, 403, 429, 500, 0]) {
    await assert.rejects(
      listCloudflareAccounts(token),
      (e) =>
        e instanceof HttpError &&
        !e.message.includes(token) &&
        e.status === (status === 429 ? 429 : status === 401 || status === 403 ? 403 : 502),
    )
  }
})

const mail = {
  APP_URL: 'https://example.org',
  EMAIL_PROVIDER: 'cloudflare',
  EMAIL_FROM: '"晨笙 Studio" <info@example.org>',
  EMAIL_REPLY_TO: 'help@example.org',
  CLOUDFLARE_EMAIL_API_TOKEN: token,
  CLOUDFLARE_EMAIL_ACCOUNT_ID: account,
}
const content = { subject: 'A subject', text: 'Body', html: '<p>Body</p>' }
const to = 'buyer@example.org'

test('Cloudflare REST 按发送时令牌发送带有名称和答复地址的邮件，仅接受目标收件人已送达或已排队的回执', async (t) => {
  let recipient = to,
    status = 'delivered'
  const fresh = 'synthetic-renewed'
  const config = accountMail({
    ...mail,
    cloudflareAccess: async (service) => {
      assert.equal(service, 'email')
      return fresh
    },
  })
  assert.equal(config.mode, 'configured')
  intercept(
    t,
    (url, init) => {
      assert.equal(url.pathname, prefix + '/email/sending/send')
      assert.equal(init.method, 'POST')
      assert.deepEqual(JSON.parse(String(init.body)), {
        ...content,
        to,
        from: { name: '晨笙 Studio', address: 'info@example.org' },
        reply_to: mail.EMAIL_REPLY_TO,
      })
      return ok({ message_id: 'fixture', [status]: [recipient] })
    },
    fresh,
  )
  for (status of ['delivered', 'queued']) assert.equal(await sendMail(config, to, content), true)
  for (status of ['suppressed_recipients', 'permanent_bounces'])
    assert.equal(await sendMail(config, to, content), false)
  recipient = 'unknown@example.org'
  status = 'queued'
  assert.equal(await sendMail(config, to, content), false)
})

test('Cloudflare 静态凭据与 Workers 绑定独立，配置残缺或包含控制字符时不换账户发信', async (t) => {
  const EMAIL = { send: async () => assert.fail('No fallback to another account') }
  const overrides = [
    { CLOUDFLARE_EMAIL_ACCOUNT_ID: undefined },
    { CLOUDFLARE_EMAIL_ACCOUNT_ID: 'bad' },
    { CLOUDFLARE_EMAIL_API_TOKEN: '' },
    { CLOUDFLARE_EMAIL_API_TOKEN: token + '\r\n' },
    { EMAIL_FROM: 'evil@example.org\n' },
    { EMAIL_FROM: 'Name <x@example.org> <bad@example.org>' },
  ]
  for (const entry of overrides) assert.equal(accountMail({ ...mail, EMAIL, ...entry }).mode, 'unavailable')
  assert.equal(accountMail({ ...mail, TENON_SANDBOX: 'true' }).mode, 'sandbox')
  const config = accountMail({ ...mail, EMAIL, EMAIL_FROM: 'noreply@example.org' })
  assert.equal(config.mode, 'configured')
  const mock = intercept(t, (_url, init) => {
    assert.equal(JSON.parse(String(init.body)).from, 'noreply@example.org')
    return ok({ queued: [to] })
  })
  assert.equal(await sendMail(config, to, content), true)
  assert.equal(await sendMail(config, to + ',third@example.org', content), false)
  assert.equal(await sendMail(config, to, { ...content, subject: 'test\r\nx' }), false)
  assert.equal(mock.mock.callCount(), 1)
})
