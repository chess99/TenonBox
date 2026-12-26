import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { localD1 } from '../../tests/local-d1.ts'
import { enabled, product } from '../product.ts'
import { profilePrice } from '../site/profiles.ts'
import { fixture, fixtureDb, other } from './fixtures.ts'
import { openD1 } from './db/runtime.ts'
import { backup, restore, snapshot, verify } from './backup.ts'
import { sqliteStore } from './local.ts'

const profile = {name:'Web thumbnail', format:'webp', quality:78, maxEdge:800}
const priced = enabled('billing') && !product.lifetime

for (const target of ['sqlite','d1']) {
  test(target+' 导出预设只对本人可见，预演、并发、重复提交和删除不会多扣积分', {skip:!priced}, async t => {
    const proxy = target === 'd1' ? await localD1() : null
    if (proxy) t.after(()=>proxy.dispose())
    const {db,register,execute} = proxy
      ? fixtureDb(await openD1(proxy.env.DB,'sandbox'), {TENON_SANDBOX:'true'})
      : await fixture()
    if ('close' in db) t.after(()=>db.close?.())
    const owner = await register(), member = await register(other)
    const cost = profilePrice()
    const save = 'actions/imageProfile.save'
    const remove = 'actions/imageProfile.remove'
    const input = {...profile, expectedCost:cost}
    const headers = {...member.headers, 'idempotency-key':randomUUID()}
    async function list(session: typeof member.headers) {
      const result=await execute('actions/imageProfile.list',{},session)
      assert.equal(result.status,200)
      return (await result.json()).items
    }
    const balance = async () => (await (await execute('state', undefined, member.headers)).json()).data.balance
    const before = await balance()
    assert.equal((await execute(save,input)).status,401)
    assert.equal((await execute(save,{...input,expectedCost:0},member.headers)).status,409)
    assert.equal((await execute(save,{...input,quality:101},member.headers)).status,400)
    assert.equal((await execute(save,{...input,format:'svg'},member.headers)).status,400)
    assert.equal((await execute(save,{...input,path:'screen.jpg'},member.headers)).status,400)
    assert.equal((await execute(save,input,{...headers,'x-preview':'true'})).status,200)
    assert.deepEqual(await list(member.headers),[])
    assert.equal(await balance(),before)
    const [first,second] = await Promise.all([execute(save,input,headers),execute(save,input,headers)])
    const receipt = await first.json()
    assert.equal(first.status,200)
    assert.equal(receipt.cost,cost)
    assert.deepEqual(await second.json(), receipt)
    assert.equal((await execute(save,{...input,name:'Edited'},headers)).status,409)
    assert.equal((await execute(save,input,member.headers)).status,409)
    assert.deepEqual(await list(member.headers), [{...profile,id:receipt.id}])
    assert.deepEqual(await list(owner.headers), [])
    assert.equal((await execute(remove,{id:receipt.id},owner.headers)).status,404)
    assert.equal(await balance(),before-cost)
    if (!proxy) {
      const copy = await sqliteStore(':memory:')
      t.after(()=>copy.close())
      const password = randomUUID()
      await restore(copy,verify(await backup(db,password),password),true)
      assert.deepEqual((await snapshot(copy)).image_profiles, (await snapshot(db)).image_profiles)
    }
    const replies = await Promise.all([1,2,3].map(i=>execute(save,{...input,name:'Profile '+i}, member.headers)))
    assert.deepEqual(replies.map(r=>r.status).sort(),[200,200,409])
    assert.equal((await list(member.headers)).length,3)
    assert.equal(await balance(),0)
    const payment = (await snapshot(db)).credit_ledger.filter(row=>row.source_id===receipt.id)
    assert.deepEqual(payment.map(row=>[row.type,row.amount]),[['consume',-cost]])
    const deletion = {...member.headers,'idempotency-key':randomUUID()}
    for(let attempt=0;attempt<2;attempt++) assert.equal((await execute(remove,{id:receipt.id},deletion)).status,200)
    assert.equal((await list(member.headers)).length,2)
    assert.equal(await balance(),0)
  })
}

test('关闭计费允许免费保存，买断站仅授权已取得权益的用户', async t => {
  const features = product.features, lifetime = product.lifetime
  t.after(()=>{product.features=features; product.lifetime=lifetime})
  for (const paid of [false,true]) {
    product.features = paid ? ['billing'] : []
    product.lifetime = paid ? {id:'pro',name:'Pro',price:990} : undefined
    const {db,register,execute} = await fixture()
    t.after(()=>db.close())
    const {headers} = await register()
    const save = () => execute('actions/imageProfile.save',{...profile,expectedCost:0},headers)
    if (paid) {
      assert.equal((await save()).status,403)
      const {orderId}=await (await execute('actions/billing.checkout',{planId:'pro'},headers)).json()
      assert.equal((await execute('actions/billing.pay',{orderId},headers)).status,200)
    }
    assert.equal((await save()).status,200)
    assert.equal((await snapshot(db)).image_profiles.length,1)
  }
})

test('账户删除时一并清理个人导出预设，保留的积分流水不收录预设名称', async t => {
  const previous = product.selfServiceDeletion
  product.selfServiceDeletion = true
  const {db,register,execute} = await fixture()
  t.after(async()=>{product.selfServiceDeletion=previous;await db.close()})
  await register()
  const {headers}=await register(other)
  const name = randomUUID()
  const save=await execute('actions/imageProfile.save',{...profile,name,expectedCost:profilePrice()},headers)
  assert.equal(save.status,200)
  assert.equal((await snapshot(db)).image_profiles.length,1)
  assert.equal((await execute('auth/delete',{email:other.email},headers)).status,200)
  const rows = await snapshot(db)
  assert.equal(rows.image_profiles.length,0)
  assert(!JSON.stringify(rows.credit_ledger).includes(name))
})
