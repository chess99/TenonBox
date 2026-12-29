import { test } from 'node:test'
import assert from 'node:assert/strict'
import { canUseAgents, product, visible } from '../product.ts'
import { fixture, other } from './fixtures.ts'

test('开启代理服务默认只允许管理员使用，关闭个人令牌后保留管理员和普通浏览器会话', async t => {
  const original = { ...product }
  t.after(() => { delete product.personalApiKeys; Object.assign(product, original) })
  product.features = ['billing', 'agents']
  delete product.personalApiKeys
  const { db, register, execute } = await fixture()
  t.after(() => db.close())
  const owner = await register()
  const member = await register(other)
  const input = { name:'Report', scopes:['workspace.read'] }
  const key = async (headers: Record<string,string>) => {
    const res = await execute('actions/agent.create', input, headers)
    assert.equal(res.status, 200)
    return { authorization: 'Bearer ' + (await res.json()).token }
  }
  assert(!canUseAgents(null))
  assert(!canUseAgents(member.user))
  assert(canUseAgents(owner.user))
  assert.equal((await execute('actions/agent.create', input, member.headers)).status, 403)
  const adminKey = await key(owner.headers)
  product.personalApiKeys = true
  const personal = await key(member.headers)
  assert.equal((await execute('actions/workspace.read', {}, personal)).status, 200)
  assert.equal((await execute('actions/my.agents', {}, member.headers)).status, 200)
  product.personalApiKeys = false
  assert.equal((await execute('actions/workspace.read', {}, personal)).status, 401)
  assert.equal((await execute('actions/workspace.read', {}, adminKey)).status, 200)
  assert.equal((await execute('actions/workspace.read', {}, member.headers)).status, 200)
  assert.equal((await execute('actions/my.agents', {}, member.headers)).status, 403)
  assert.equal((await (await execute('state',undefined,member.headers)).json()).agents,undefined)
  for (const route of ['/zh/settings/api-keys','/api-explorer']) {
    const page = async (headers: Record<string,string>) =>
      (await (await execute('session?page='+route, undefined, headers)).json()).page.info
    assert.equal((await page({})).available, false)
    assert.equal((await page(member.headers)).available, false)
    assert.equal((await page(owner.headers)).available, true)
  }
  assert.equal((await (await execute('operations',undefined,member.headers)).json()).some((op:{name:string})=>op.name==='my.agents'),false)
})

test('买断站不提供积分页面，停用模块的路由不进入页面快照', async t => {
  const { features,lifetime } = product
  t.after(() => { product.features = features; product.lifetime = lifetime })
  product.features = ['billing']
  product.lifetime = {id:'permanent',name:'Lifetime',price:900}
  const { db,execute } = await fixture()
  t.after(() => db.close())
  for (const route of ['/settings/credits','/settings/api-keys','/chat','/blog','/blog/sample','/studio','/settings/tickets']) {
    assert.equal(visible(route), false,route)
    const { page } = await (await execute('session?page=/zh'+route)).json()
    assert.equal(page.info.available, false,route)
    assert.equal(page.info.publicPage, false,route)
  }
  assert(visible('/settings/billing'))
  assert(visible('/settings/payments'))
})
