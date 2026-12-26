import assert from 'node:assert/strict'
import test from 'node:test'
import { operations } from '../domain/index.ts'
import { enabled, product } from '../product.ts'
import { available } from './features.ts'
import { fixture, other } from './fixtures.ts'
import { openapi } from './protocol.ts'

test('OpenAPI 的认证、可见性、审批与当前模块和浏览器作用域一致', async t => {
  const features = product.features
  t.after(() => { product.features = features })
  for (const machine of [false,true]) {
    product.features = [...features.filter(name => name !== 'agents'), ...(machine ? ['agents'] : [])]
    const spec = await openapi(new URL('https://app.example.org')).json()
    assert.equal(spec.components.securitySchemes.session.name,'__Secure-better-auth.session_token')
    assert.equal(!!spec.components.securitySchemes.bearer,machine)
    assert.equal(!!spec.components.schemas.Approval,machine)
    for (const op of operations) {
      const endpoint = spec.paths['/api/actions/'+op.name]
      if (op.role === 'system' || !available(op.name)) {
        assert(!endpoint,op.name)
        continue
      }
      const post = endpoint.post
      const token = machine && !op.browserOnly
      assert.deepEqual(post.security,token ? [{session:[]},{bearer:[]}] : [{session:[]}],op.name)
      assert.equal(post['x-browser-only'],!token)
      assert.equal(post['x-write'],op.write)
      assert.equal(post['x-requires-approval'],token && !!op.approval)
      assert.equal(post.responses['409'].$ref,'#/components/responses/ActionError')
      assert.deepEqual(post.requestBody.content['application/json'].schema,op.schema)
      const variants = post.responses['200'].content['application/json'].schema.anyOf
      assert.equal(variants[1].$ref,'#/components/schemas/Preview')
      assert.equal(variants.length,post['x-requires-approval'] ? 3 : 2)
    }
    const local = await openapi(new URL('http://127.0.0.1:5173')).json()
    assert.equal(local.components.securitySchemes.session.name,'tenon-5173-better-auth.session_token')
  }
})

test('真实业务响应与订单白名单、分页、预演、审批和错误契约相符', {skip:!enabled('billing')}, async t => {
  const {db, execute, register} = await fixture()
  t.after(() => db.close())
  const admin = await register(), buyer = await register(other)
  const spec = await (await execute('openapi.json')).json()
  assert.equal(spec.components.securitySchemes.session.name, buyer.headers.cookie.split('=')[0])
  const output = (op:string) => spec.paths['/api/actions/'+op].post.responses['200'].content['application/json'].schema.anyOf[0]
  const order = output('billing.order')
  assert.equal(order.additionalProperties,false)
  assert.deepEqual(order,output('billing.checkout').properties.order)
  assert.deepEqual(order,output('billing.renew').properties.order)
  assert.deepEqual(order,output('my.orders').properties.items.items)
  const json = async (path:string, input:object, headers:Record<string,string> = buyer.headers) => {
    const response = await execute('actions/'+path,input,headers)
    assert.equal(response.status,200,path)
    return response.json()
  }
  const draft = await json('billing.checkout',{planId:'spark'},{...buyer.headers,'x-preview':'true'})
  assert.equal(draft.preview,true)
  assert.deepEqual(spec.components.schemas.Preview.required.filter((key:string) => !(key in draft)),[])
  assert.equal((await json('my.orders',{})).total,0)
  const {orderId} = await json('billing.checkout',{planId:'spark'})
  const input = {orderId}
  const account = async () => {
    const view = await json('billing.order',input)
    const list = await json('my.orders',{})
    assert.deepEqual(list,{items:[view],total:1})
    const summary = await (await execute('state',undefined,buyer.headers)).json()
    assert.deepEqual(summary.data.orders[0],view)
    assert.deepEqual(order.required.filter((key:string) => !(key in view)),[])
    for (const key of Object.keys(view)) assert(Object.hasOwn(order.properties,key),key)
    for (const key of ['checkout','reference','invoiceId','commission','stripeRefund']) {
      assert(!Object.hasOwn(order.properties,key) && !Object.hasOwn(view,key))
    }
  }
  await account()
  await json('billing.pay',input)
  await account()
  const denied = await execute('actions/billing.order',input,admin.headers)
  assert.equal(denied.status,404)
  assert.equal(typeof (await denied.json()).error,'string')
  if (enabled('agents')) {
    const {token} = await json('agent.create',{name:'order check',scopes:['billing.checkout','billing.order']})
    const agent = {authorization:'Bearer '+token}
    const listing = await (await execute('mcp',{jsonrpc:'2.0',id:1,method:'tools/list',params:{}},agent)).json()
    const tools = listing.result.tools
    const contract = (name:string) => tools.find((tool:{name:string}) => tool.name === name).outputSchema
    assert.deepEqual(contract('billing.order').anyOf, [order, spec.components.schemas.Preview])
    assert.deepEqual(contract('billing.checkout').anyOf, [
      output('billing.checkout'), spec.components.schemas.Preview, spec.components.schemas.Approval,
    ])
    const approval = await json('billing.checkout',{planId:'spark'},agent)
    assert.deepEqual(Object.keys(approval).sort(),spec.components.schemas.Approval.required)
    assert.equal(approval.status,'pending')
    assert.deepEqual(await json('billing.order',input,agent),await json('billing.order',input))
  }
  await json('billing.refund',input,admin.headers)
  await account()
})
