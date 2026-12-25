import assert from 'node:assert/strict'
import { test } from 'node:test'
import { enabled } from '../../../product.ts'
import { jsonLd, publicPageData } from '../../../platform/seo.ts'
import { checkDisabled, fixture, origin, other } from '../../../platform/fixtures.ts'

test('停用 content 后拒绝操作、隐藏接口并保留数据表', { skip: enabled('content') }, () =>
  checkDisabled('content', 'post.publish'))

test('文章首屏元数据保留作者内容，模板只接收结构化字段', { skip: !enabled('content') }, async () => {
  const { db, execute, register } = await fixture()
  const owner = await register()
  const body = '</noscript><script>bad()</script> & "$&"'
  assert.equal((await execute('actions/post.publish', { title: '标题<script>', slug: 'post', body }, owner.headers)).status, 200)
  const { info } = await publicPageData(new URL(origin + '/blog/post'), db, { TENON_SANDBOX: 'true' })
  assert.equal(info.article?.body, body)
  assert.equal(info.article?.title, '标题<script>')
  assert.equal(jsonLd(info)['@type'], 'Article')

})

test('公开首屏只序列化匿名视图和文章公开字段', { skip: !enabled('content') }, async t => {
  const secret = crypto.randomUUID()
  const env = {
    TENON_SANDBOX: 'true', APP_URL: origin, GOOGLE_CLIENT_ID: secret, GOOGLE_CLIENT_SECRET: secret,
    STRIPE_SECRET_KEY: secret, STRIPE_WEBHOOK_SECRET: secret, TENON_SETTINGS_KEY: secret,
  }
  const { db, register, execute } = await fixture(env)
  t.after(() => db.close())
  const owner = await register()
  for (const slug of ['one', 'two']) {
    const response = await execute('actions/post.publish', {
      slug, title: slug, body: '正文', category: '设计',
    }, owner.headers)
    assert.equal(response.status, 200)
  }
  const page = (path: string) => publicPageData(new URL(path, origin), db, env)
  const list = await page('/blog')
  const detail = await page('/blog/one')
  assert.deepEqual(list.state.oauth, ['google'])
  assert.equal(list.state.user, null)
  assert.deepEqual(list.state.permissions, [])
  assert.deepEqual(list.state.agents, [])
  assert(!('admin' in list.state || 'admin' in list.state.data))
  const anonymous = await (await execute('state')).json()
  assert.deepEqual(JSON.parse(JSON.stringify(list.state.data)), {
    ...anonymous.data,
    plans: [],
  })
  assert.deepEqual(list.posts?.categories, ['设计'])
  assert.equal(list.posts?.total, 2)
  assert(!list.posts?.items.some(item => 'body' in item))
  assert.equal(detail.posts, undefined)
  assert.equal(detail.info.article?.related[0].slug, 'two')
  assert.equal(jsonLd(detail.info)['@type'], 'Article')
  assert.equal(jsonLd(list.info)['@type'], 'WebPage')
  const serialized = JSON.stringify([list, detail])
  for (const value of [secret, owner.user.email, owner.user.id, owner.headers.cookie]) assert(!serialized.includes(value))
  await assert.rejects(publicPageData(new URL(origin), db, { TENON_SANDBOX: 'false' }), /数据库环境不匹配/)
})

test('51 篇五万字文章不进入工作区，摘要检索与全文详情独立', { skip: !enabled('content') }, async t => {
  const { db, register, execute } = await fixture()
  t.after(() => db.close())
  const admin = await register(), member = await register(other)
  const marker = '长文结尾标记'
  const body = '山'.repeat(50000 - marker.length) + marker
  for (let i = 0; i < 51; i++) {
    const result = await execute('actions/post.publish', {
      title: '作品集' + i, slug: '群山-' + i, body, category: i === 50 ? '随笔' : '设计',
    }, admin.headers)
    assert.equal(result.status, 200)
  }
  for (const [role, headers] of [['匿名', {}], ['用户', member.headers], ['管理员', admin.headers]] as const) {
    const response = await execute('state', undefined, headers)
    assert.equal(response.status, 200)
    const bytes = await response.arrayBuffer()
    t.diagnostic(role + ' /api/state ' + bytes.byteLength + ' B')
    assert(bytes.byteLength < 16 * 1024)
    assert(!('posts' in JSON.parse(new TextDecoder().decode(bytes)).data))
  }
  assert(!('posts' in await (await execute('actions/workspace.read', {}, member.headers)).json()))
  const page = await (await execute('posts?limit=100')).json()
  assert.equal(page.total, 51)
  assert.equal(page.items.length, 51)
  assert.deepEqual(page.categories.sort(), ['设计', '随笔'])
  assert(!JSON.stringify(page).includes(marker))
  for (const item of page.items) {
    assert.deepEqual(Object.keys(item).sort(), ['category', 'createdAt', 'excerpt', 'id', 'slug', 'title', 'updatedAt'])
    assert(item.excerpt.startsWith('山'))
  }
  const filter = { query: marker, category: '设计', limit: 2, offset: 49 }
  const list = await (await execute('posts?query=' + marker + '&category=设计&limit=2&offset=49')).json()
  assert.equal(list.total, 50)
  assert.equal(list.items.length, 1)
  assert.deepEqual(await (await execute('actions/post.list', filter, member.headers)).json(), list)
  const slug = '群山-0'
  const { related, ...article } = await (await execute('posts/' + encodeURIComponent(slug))).json()
  assert.equal(article.body, body)
  assert(!('userId' in article))
  assert.equal(related.length, 3)
  assert(related.every((p: typeof article) => p.category === '设计' && p.slug !== slug && !('body' in p)))
  assert.deepEqual(await (await execute('actions/post.get', { slug }, member.headers)).json(), { ...article, version:1 })
  assert.equal((await execute('posts/missing')).status, 404)
  assert.equal((await execute('posts?limit=101')).status, 400)
  assert.equal((await execute('posts?offset=-1')).status, 400)
  assert.equal((await execute('actions/post.get', { slug })).status, 401)
  if (enabled('agents')) {
    const { token } = await (await execute('actions/agent.create', {
      name: '文章阅读', scopes: ['post.get'],
    }, member.headers)).json()
    const headers = { authorization: 'Bearer ' + token }
    assert.deepEqual(await (await execute('actions/post.get', { slug }, headers)).json(), { ...article, version:1 })
    assert.equal((await execute('actions/post.list', {}, headers)).status, 403)
  }
})

test('发布操作和编辑器共用版本，冲突不覆盖草稿，归档保留历史', { skip: !enabled('content') }, async t => {
  const { db, register, execute } = await fixture()
  t.after(() => db.close())
  const { headers } = await register()
  const fields = { title:'First', body:'Draft one', slug:'revision-test' }
  const publish = (input:object) => execute('actions/post.publish', input, headers)
  const article = await (await publish(fields)).json()
  assert.equal(article.version, 1)
  const path = 'editorial/' + article.id
  const draft = await (await execute(path, {...fields, title:'Draft', version:1}, headers)).json()
  assert.equal(draft.version, 2)
  assert.equal((await publish({...fields,...article})).status, 409)
  const prior = await (await execute('actions/post.get', {slug:fields.slug}, headers)).json()
  assert.equal(prior.title, 'First')
  assert.equal(prior.version, undefined)
  const next = await (await publish({...fields, id:article.id, title:'Final', version:2})).json()
  assert.equal(next.version, 3)
  assert.equal((await execute('actions/post.remove', next, headers)).status, 200)
  assert.equal((await execute('posts/' + fields.slug)).status, 404)
  const archived = await (await execute(path, undefined, headers)).json()
  assert.equal(archived.archived, true)
  assert.equal(archived.history.length, 3)
})
