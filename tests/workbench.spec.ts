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
