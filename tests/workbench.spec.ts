import {test,expect,type Page} from '@playwright/test'
import {randomUUID} from 'node:crypto'
import {readFile} from 'node:fs/promises'

const adminPassword=randomUUID()
test.beforeAll(async({request,baseURL})=>{
  const signup=await request.post('/api/auth/register',{headers:{Origin:baseURL!},
    data:{email:'operator@example.org',password:adminPassword,name:'编辑'}})
  expect(signup.ok()).toBeTruthy()
  expect((await signup.json()).user.role).toBe('admin')
})

async function fit(page:Page) {
  const overflow=await page.evaluate(()=>document.documentElement.scrollWidth - window.innerWidth)
  expect(overflow, page.url()).toBeLessThanOrEqual(1)
}

test('访客输入保留，注册、生成、下载和重新打开作品',async({page})=>{
  const errors:string[]=[]
  page.on('pageerror',e=>errors.push(e.message))
  await page.goto('/')
  const prompt=page.locator('#prompt')
  await prompt.fill('潮水来信')
  await page.getByRole('button',{name:'16:9'}).click()
  const create=page.getByRole('button',{name:/生成海报/})
  await create.click()
  await expect(page.locator('input[type="email"]')).toBeVisible()
  if(!page.url().includes('/register'))await page.locator('a[href="/register"]').first().click()
  await page.locator('input[name="name"]').fill('创作者')
  await page.locator('input[type="email"]').fill('reader@example.org')
  await page.locator('input[type="password"]').first().fill(randomUUID())
  await page.locator('form button[type="submit"]').first().click()
  await expect(prompt).toHaveValue('潮水来信')
  await create.click()
  const download=page.waitForEvent('download')
  await page.locator('a[download]').first().click()
  const file=await download
  expect(file.suggestedFilename()).toMatch(/\.svg$/)
  expect(await readFile(await file.path(),'utf8')).toContain('<svg')
  await page.goto('/studio')
  await expect(page.getByText('潮水来信').first()).toBeVisible()
  for(const path of ['/','/studio','/pricing','/billing','/settings','/keys','/support','/rewards']){
    await page.setViewportSize({width:375,height:810})
    await page.goto(path)
    await expect(page.locator(path==='/'?'#prompt':'h1').first()).toBeVisible()
    await fit(page)
  }
  expect(errors).toEqual([])
})

test('付费、提交工单、语言和主题设置跨刷新保留',async({page})=>{
  await page.goto('/register')
  await page.locator('input[name="name"]').fill('客户')
  await page.locator('input[type="email"]').fill('paying@example.org')
  await page.locator('input[type="password"]').fill(randomUUID())
  await page.locator('form button[type="submit"]').click()
  await expect(page.locator('#prompt')).toBeVisible()
  await page.goto('/pricing')
  await page.getByRole('button',{name:'购买积分'}).click()
  const dialog=page.getByRole('dialog')
  await expect(dialog).toContainText('$9')
  await dialog.getByRole('button',{name:/确认支付/}).click()
  await expect(page).toHaveURL(/\/billing/)
  await expect(page.locator('a[href="/billing"]').filter({hasText:'130'}).first()).toBeVisible()
  await page.goto('/support')
  await page.locator('input[name="subject"]').fill('发票')
  await page.locator('textarea[name="body"]').first().fill('如何查看支付记录？')
  await page.getByRole('button',{name:'提交工单'}).click()
  await page.locator('summary').filter({hasText:'发票'}).click()
  await expect(page.getByText('如何查看支付记录？')).toBeVisible()
  await page.getByTitle('切换主题').click()
  await page.getByTitle('English').click()
  await expect(page.locator('html')).toHaveAttribute('lang','en')
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-theme','dark')
  await expect(page.getByRole('button',{name:'Open ticket'})).toBeVisible()
  await fit(page)
})

test('两轮对话可重开、删除，已扣积分不会因删除返还',async({page})=>{
  await page.goto('/register')
  await page.locator('input[name="name"]').fill('读者')
  await page.locator('input[type="email"]').fill('chat@example.org')
  await page.locator('input[type="password"]').fill(randomUUID())
  await page.locator('form button[type="submit"]').click()
  await expect(page.locator('#prompt')).toBeVisible()
  await page.goto('/chat')
  let rounds=0
  for(const text of ['写一个春日故事','再帮我取个标题']){
    await page.locator('.composer textarea').fill(text)
    await page.getByTitle('发送',{exact:true}).click()
    await expect(page.locator('.feed article')).toHaveCount(++rounds)
  }
  await page.reload()
  await expect(page.locator('.feed article')).toHaveCount(2)
  await page.getByTitle('删除对话').click()
  await page.getByRole('button',{name:'确认删除'}).click()
  await expect(page.locator('.feed article')).toHaveCount(0)
  const json=await (await page.request.get('/api/state')).json()
  expect(json.data.conversations).toHaveLength(0)
  expect(json.data.balance).toBe(28)
})

test('中文文章、分类、搜索及无脚本元数据',async({page,request,baseURL})=>{
  const session=await request.post('/api/auth/login',{headers:{Origin:baseURL!},
    data:{email:'operator@example.org',password:adminPassword}})
  expect(session.ok()).toBeTruthy()
  const slug='制作海报'
  const path='/blog/'+encodeURIComponent(slug)
  const published=await request.post('/api/actions/post.publish',{headers:{Origin:baseURL!,'Idempotency-Key':randomUUID()},
    data:{title:'群山 & 海报',body:'## 版画入门\n\n一张有 **层次** 的作品',category:'设计',slug}})
  expect(published.ok()).toBeTruthy()
  const raw=await (await request.get(path)).text()
  expect(raw).toContain('群山 &amp; 海报')
  expect(raw).toContain('property="og:type" content="article"')
  expect(await (await request.get('/sitemap.xml')).text()).toContain(path)
  await page.goto('/blog')
  await page.getByRole('searchbox').fill('版画')
  await page.getByRole('combobox',{name:'分类'}).selectOption({label:'设计'})
  await page.getByText('群山 & 海报',{exact:true}).first().click()
  await expect(page.locator('.markdown strong')).toHaveText('层次')
  for(const path of ['/help','/terms','/cases','/changelog','/privacy']){
    await page.goto(path)
    await expect(page.locator('h1').first()).toBeVisible()
    await fit(page)
  }
})

test('管理员发布套餐，定价页同步，移动后台不溢出',async({page,baseURL})=>{
  const session=await page.request.post('/api/auth/login',{headers:{Origin:baseURL!},
    data:{email:'operator@example.org',password:adminPassword}})
  expect(session.ok()).toBeTruthy()
  await page.goto('/admin?section=catalog')
  await page.getByRole('button',{name:'新增套餐'}).click()
  const dialog=page.getByRole('dialog')
  for(const [key,value] of Object.entries({name:'小批量印刷',id:'mini-print',credits:'20',price:'2.99'})){
    await dialog.locator('input[name="'+key+'"]').fill(value)
  }
  await dialog.getByRole('button',{name:'保存套餐'}).click()
  await expect(dialog).toBeHidden()
  await page.goto('/pricing')
  await expect(page.getByText('小批量印刷',{exact:true})).toBeVisible()
  await expect(page.getByText('$2.99',{exact:true})).toBeVisible()
  await page.setViewportSize({width:360,height:780})
  for(const tab of ['overview','catalog','users','tasks','orders','codes','approvals']){
    await page.goto('/admin?section='+tab)
    await expect(page.locator('h1').first()).toBeVisible()
    await fit(page)
  }
})

test('后台按页查人、发积分、分组授权和待处理跳转，中英文与移动端翻页',async({page,request,baseURL})=>{
  const headers={Origin:baseURL!}
  const email='roster@example.org'
  const signup=await request.post('/api/auth/register',{headers,data:{email,name:'分页成员',password:randomUUID()}})
  expect(signup.ok()).toBeTruthy()
  const post=(op:string,data:object)=>page.request.post('/api/actions/'+op,{
    headers:{...headers,'Idempotency-Key':randomUUID()},data})
  const ticket=await request.post('/api/actions/ticket.open',{headers:{...headers,'Idempotency-Key':randomUUID()},
    data:{subject:'测试分页工单',body:'检索消息正文'}})
  expect(ticket.ok()).toBeTruthy()
  expect((await page.request.post('/api/auth/login',{headers,
    data:{email:'operator@example.org',password:adminPassword}})).ok()).toBeTruthy()
  expect((await post('role.save',{name:'审阅组',scopes:['ticket.list']})).ok()).toBeTruthy()
  expect((await post('redeem.create',{amount:12,limit:2,count:12,days:7})).ok()).toBeTruthy()
  await page.goto('/admin')
  await expect(page.locator('.trend .bars')).toHaveCount(7)
  await page.locator('.queue').getByRole('button',{name:/未关闭工单/}).click()
  await expect(page.getByLabel('筛选状态')).toHaveValue('open')
  await page.getByRole('searchbox').fill('检索消息正文')
  await expect(page.locator('.ticket-list summary').filter({hasText:email})).toHaveCount(1)
  await page.goto('/admin?section=users')
  await page.getByRole('searchbox').fill(email)
  await page.getByRole('button',{name:'分页成员'}).click()
  const modal=page.getByRole('dialog')
  await expect(modal).toContainText(email)
  await modal.getByRole('button',{name:'发放积分'}).click()
  await modal.locator('input[name="amount"]').fill('7')
  await modal.getByRole('button',{name:'确认发放'}).click()
  await expect(modal).toContainText('管理员发放了 7 点积分')
  expect((await (await request.get('/api/state')).json()).data.balance).toBe(37)
  await page.keyboard.press('Escape')
  await page.goto('/admin?section=roles')
  await page.getByRole('button',{name:/成员 · 0/}).click()
  await modal.getByRole('searchbox').fill(email)
  await expect(modal.locator('.list .row')).toHaveCount(1)
  page.once('dialog',d=>d.accept())
  await modal.getByRole('button',{name:'添加成员'}).click()
  await expect(modal.getByRole('button',{name:'移除成员'})).toBeVisible()
  expect((await (await request.get('/api/state')).json()).permissions).toEqual(['ticket.list'])
  await page.keyboard.press('Escape')
  await page.goto('/admin?section=orders')
  await page.getByRole('button',{name:'筛选用户'}).click()
  await modal.getByRole('searchbox').fill(email)
  await modal.getByRole('button',{name:/分页成员/}).click()
  await expect(page.locator('.pager')).toContainText('共 0 条')
  await page.getByRole('button',{name:'清除筛选'}).click()
  await fit(page)
  await page.getByTitle('切换主题').click()
  await page.getByTitle('English').click()
  await expect(page.locator('html')).toHaveAttribute('lang','en')
  await page.setViewportSize({width:360,height:780})
  await page.goto('/admin?section=codes')
  await expect(page.locator('html')).toHaveAttribute('data-theme','dark')
  await expect(page.locator('.pager')).toContainText('12 records')
  await page.getByTitle('Next page').click()
  await expect(page.locator('tbody tr')).toHaveCount(2)
  await fit(page)
  await page.getByTitle('Previous page').click()
  await expect(page.locator('tbody tr')).toHaveCount(10)
  await page.getByRole('searchbox').fill('no-match')
  await expect(page.getByText('No matches. Clear filters')).toBeVisible()
  await page.getByText('No matches. Clear filters').click()
  await expect(page.locator('tbody tr')).toHaveCount(10)
  await fit(page)
})

test('复用首屏之外的月付订单，历史翻页后继续支付',async({page,baseURL})=>{
  const headers={Origin:baseURL!}
  const signup=await page.request.post('/api/auth/register',{headers,
    data:{name:'订阅用户',email:'older-order@example.org',password:randomUUID()}})
  expect(signup.ok()).toBeTruthy()
  const checkout=async(planId:string)=>{
    const response=await page.request.post('/api/actions/billing.checkout',{
      headers:{...headers,'Idempotency-Key':randomUUID()},data:{planId}})
    expect(response.ok()).toBeTruthy()
    return (await response.json()).orderId
  }
  const id=await checkout('studio-month')
  for(let i=0;i<21;i++)await checkout('spark')
  await page.goto('/pricing')
  const detail=page.waitForResponse(r=>r.url().endsWith('/api/actions/billing.order'))
  await page.getByRole('button',{name:'按月订阅'}).click()
  const dialog=page.getByRole('dialog')
  await expect(dialog).toContainText(id)
  expect((await (await detail).json()).id).toBe(id)
  await dialog.getByRole('button',{name:'稍后支付'}).click()
  await page.goto('/billing')
  const orders=page.getByRole('navigation',{name:'订单'})
  await orders.getByText('下一页').click()
  const row=page.locator('.list .row').filter({hasText:id})
  await expect(row).toBeVisible()
  await page.getByTitle('切换主题').click()
  await page.getByTitle('English').click()
  await page.setViewportSize({width:375,height:810})
  await fit(page)
  await row.getByRole('button',{name:'Pay',exact:true}).click()
  await expect(dialog).toContainText(id)
  await dialog.getByRole('button',{name:/Confirm payment/}).click()
  await expect(dialog).toBeHidden()
  await expect(row).toContainText('paid')
  await page.getByRole('navigation',{name:'Orders'}).getByText('Previous').click()
  await expect(row).toHaveCount(0)
  await page.goto('/inbox')
  await page.getByRole('navigation',{name:'Activity'}).getByText('Next').click()
  await expect(page.getByText('Page 2')).toBeVisible()
  await fit(page)
})

test('文章翻页、按需编辑和关联阅读',async({page,baseURL})=>{
  const headers={Origin:baseURL!}
  expect((await page.request.post('/api/auth/login',{headers,
    data:{email:'operator@example.org',password:adminPassword}})).ok()).toBeTruthy()
  for(let i=0;i<11;i++){
    const response=await page.request.post('/api/actions/post.publish',{
      headers:{...headers,'Idempotency-Key':randomUUID()},
      data:{slug:'serial-'+i,title:'印刷手记 '+i,category:'装帧',body:'折页'.repeat(90)+'校样 '+i}})
    expect(response.ok()).toBeTruthy()
  }
  await page.goto('/blog')
  await page.getByRole('combobox',{name:'分类'}).selectOption({label:'装帧'})
  await expect(page.locator('.blog-line')).toHaveCount(10)
  await page.getByRole('navigation',{name:'博客'}).getByText('下一页').click()
  await expect(page.locator('.blog-line')).toHaveCount(1)
  await page.getByText('印刷手记 0',{exact:true}).click()
  await expect(page.locator('.markdown')).toContainText('校样 0')
  await expect(page.locator('.article-page a[href^="/blog/"]')).toHaveCount(3)
  await page.locator('.article-page a[href^="/blog/"]').first().click()
  await expect(page.locator('.markdown')).toContainText('校样 10')
  await page.goto('/admin?section=posts')
  await page.getByRole('searchbox').fill('serial-0')
  const detail=page.waitForResponse(r=>r.url().endsWith('/api/actions/post.get'))
  await page.locator('.records .row').filter({hasText:'印刷手记 0'}).getByText('编辑').click()
  expect((await (await detail).json()).slug).toBe('serial-0')
  await expect(page.locator('#post-input')).toHaveValue(/校样 0$/)
  await page.locator('#post-input').fill('修订后的校样')
  await page.getByRole('dialog').getByText('发布',{exact:true}).click()
  await expect(page.getByRole('dialog')).toBeHidden()
  await page.setViewportSize({width:375,height:810})
  await page.goto('/blog/serial-0')
  await expect(page.locator('.markdown')).toHaveText('修订后的校样')
  await fit(page)
})

test('长工单跨页后仍能读到首条和最新回复',async({page,baseURL})=>{
  const headers={Origin:baseURL!}
  expect((await page.request.post('/api/auth/register',{headers,
    data:{name:'提问者',email:'thread@example.org',password:randomUUID()}})).ok()).toBeTruthy()
  const send=async(op:string,data:object)=>{
    const response=await page.request.post('/api/actions/ticket.'+op,{
      headers:{...headers,'Idempotency-Key':randomUUID()},data})
    expect(response.ok()).toBeTruthy()
    return response.json()
  }
  const {id}=await send('open',{subject:'历史工单',body:'最初的问题'})
  for(let i=1;i<=51;i++)await send('reply',{id,body:'后续回复 '+i})
  await page.goto('/support')
  await page.getByText('历史工单',{exact:false}).first().click()
  await expect(page.getByText('最初的问题')).toBeVisible()
  await expect(page.getByText('后续回复 51',{exact:true})).toBeVisible()
  for(let i=1;i<=20;i++)await send('open',{subject:'新问题 '+i,body:'还需确认'})
  await page.setViewportSize({width:375,height:810})
  await page.reload()
  await page.getByRole('navigation',{name:'我的工单'}).getByText('下一页').click()
  await page.locator('summary').filter({hasText:'历史工单'}).click()
  await expect(page.getByText('最初的问题')).toBeVisible()
  await expect(page.getByText('后续回复 51',{exact:true})).toBeVisible()
  await fit(page)
})

test('扫码支付通过单笔订单轮询，入账后刷新工作区',async({page,baseURL})=>{
  const headers={Origin:baseURL!}
  expect((await page.request.post('/api/auth/register',{headers,
    data:{name:'扫码用户',email:'scan@example.org',password:randomUUID()}})).ok()).toBeTruthy()
  // 只模拟浏览器中的扫码渠道。订单创建、精确查询和入账均使用本机沙盒。
  await page.route('**/api/state?*',async route=>{
    const response=await route.fetch()
    const state=await response.json()
    state.sandbox=false
    state.providers.payments=['scan']
    await route.fulfill({response,json:state})
  })
  let orderId=''
  await page.route('**/api/payments/scan/session',route=>{
    orderId=route.request().postDataJSON().orderId
    return route.fulfill({json:{qr:'/tenon.svg'}})
  })
  await page.goto('/pricing')
  await page.locator('.pricing section').filter({hasText:'$9'}).getByRole('button',{name:'购买积分'}).click()
  const dialog=page.getByRole('dialog')
  const getOrder=()=>page.waitForResponse(r=>r.url().endsWith('/api/actions/billing.order'))
  const scan=dialog.getByRole('button',{name:/scan/})
  await expect(scan).toBeEnabled()
  const ready=getOrder()
  await scan.click()
  await ready
  await expect(dialog.getByRole('img')).toBeVisible()
  const check=getOrder()
  await dialog.getByText('刷新支付状态').click()
  expect((await (await check).json()).status).toBe('pending')
  const poll=getOrder()
  const paid=await page.request.post('/api/actions/billing.pay',{
    headers:{...headers,'Idempotency-Key':randomUUID()},data:{orderId}})
  expect(paid.ok()).toBeTruthy()
  expect((await (await poll).json()).status).toBe('paid')
  await expect(dialog).toBeHidden()
  await expect(page).toHaveURL(/\/billing/)
  await expect(page.locator('a.balance')).toContainText('130')
})

test('历史会话与令牌翻页、加载更早消息和撤销旧令牌',async({page,baseURL})=>{
  // 大批量建历史数据使用独立沙盒，避免与其他浏览器场景共享同一地址的限流窗口。
  const {sqliteStore}=await import('../src/platform/local.ts')
  const {createApi}=await import('../src/platform/api.ts')
  const db=await sqliteStore(':memory:')
  const api=createApi(db,{TENON_SANDBOX:'true'})
  page.once('close',()=>db.close())
  await page.route('**/api/**',async route=>{
    const req=route.request()
    const response=await api(new Request(req.url(),{
      method:req.method(),headers:await req.allHeaders(),body:req.postDataBuffer()??undefined,
    }))
    await route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:Buffer.from(await response.arrayBuffer())})
  })
  const post=(path:string,data:object,cookie='')=>api(new Request(baseURL+'/api/'+path,{
    method:'POST',headers:{origin:baseURL!,cookie,'content-type':'application/json','Idempotency-Key':randomUUID()},
    body:JSON.stringify(data),
  }))
  const signup=await post('auth/register',{name:'读者',email:'history@example.org',password:randomUUID()})
  expect(signup.status).toBe(200)
  const cookie=signup.headers.get('set-cookie')!.split(';')[0]
  const [name,value]=cookie.split('=')
  await page.context().addCookies([{name,value,url:baseURL!,httpOnly:true}])
  const action=async(name:string,data:object)=>{
    const res=await post('actions/'+name,data,cookie)
    expect(res.status,name).toBe(200)
    return res.json()
  }
  const {orderId}=await action('billing.checkout',{planId:'spark'})
  await action('billing.pay',{orderId})
  let id:string|undefined
  for(let i=0;i<21;i++){
    const turn=await action('ai.chat',{id,prompt:i?'继续 '+i:'春日序章'})
    id=turn.id
    await action('ai.finish',{taskId:turn.taskId,success:true})
  }
  for(let i=0;i<101;i++)await action('agent.create',{name:'钥匙 '+i,scopes:['workspace.read']})
  for(let i=0;i<20;i++)await action('ai.chat',{prompt:'随笔 '+i})
  await page.goto('/chat')
  await page.locator('.chat-history .pager').getByText('下一页').click()
  await page.locator('.chat-history').getByText('春日序章').click()
  await expect(page.locator('.feed article')).toHaveCount(20)
  await expect(page.locator('.feed .bubble').first()).toHaveText('继续 1')
  await page.getByTitle('切换主题').click()
  await page.getByTitle('English').click()
  await page.setViewportSize({width:375,height:810})
  await page.getByRole('button',{name:'Load earlier messages'}).click()
  await expect(page.locator('.feed article')).toHaveCount(21)
  await expect(page.locator('.feed .bubble').first()).toHaveText('春日序章')
  await fit(page)
  await page.reload()
  await expect(page.locator('.chat-room h1')).toHaveText('春日序章')
  await page.goto('/keys')
  await page.getByLabel('Key status').selectOption('active')
  const keys=page.getByRole('navigation',{name:'API keys'})
  for(let i=0;i<5;i++)await keys.getByText('Next').click()
  const key=page.locator('.card').filter({hasText:'钥匙 0'})
  page.once('dialog',dialog=>dialog.accept())
  await key.getByRole('button',{name:'Revoke'}).click()
  await expect(key).toHaveCount(0)
  await expect(keys.getByText('Page 5')).toBeAttached()
  await page.getByLabel('Key status').selectOption('revoked')
  await expect(key).toContainText('Revoked')
  await fit(page)
})

test('失败提示与音频、文本和动画下载',async({page,baseURL})=>{
  const headers={Origin:baseURL!}
  const signup=await page.request.post('/api/auth/register',{headers,
    data:{name:'乐手',email:'media@example.org',password:randomUUID()}})
  expect(signup.ok()).toBeTruthy()
  const action=async(name:string,data:object)=>{
    const res=await page.request.post('/api/actions/'+name,{
      headers:{...headers,'Idempotency-Key':randomUUID()},data})
    expect(res.status(),name).toBe(200)
    return res.json()
  }
  await action('ai.create',{kind:'music',prompt:'暮色'})
  await page.goto('/studio')
  await page.getByTitle('English').click()
  await page.getByText('暮色').click()
  await page.getByRole('button',{name:'Simulate failure'}).click()
  await expect(page.locator('.toast').first()).toContainText('Task failed')
  await expect(page.getByText('Saved to library')).toHaveCount(0)
  for(const [kind,ext] of [['music','wav'],['text','txt'],['video','svg']]){
    const {taskId}=await action('ai.create',{kind,prompt:'春日作品 '+kind})
    await action('ai.finish',{taskId,success:true})
    await page.goto('/studio')
    await page.getByText('春日作品 '+kind).click()
    const dialog=page.getByRole('dialog')
    if(kind==='music')await expect(dialog.locator('audio')).toHaveAttribute('src',/media\.wav$/)
    if(kind==='video')await expect(dialog.locator('img')).toHaveAttribute('src',/media\.svg$/)
    const download=page.waitForEvent('download')
    await dialog.locator('a[download]').click()
    const file=await download
    expect(file.suggestedFilename().endsWith('.'+ext)).toBeTruthy()
    const body=await readFile(await file.path())
    if(kind==='music')expect(body.toString('ascii',0,4)).toBe('RIFF')
    else expect(body.toString()).toContain(kind==='video'?'<animateTransform':'春日作品 text')
  }
})
