import {test,expect} from '@playwright/test'
import {randomUUID} from 'node:crypto'
import {enabled} from '../src/product'
import {fit,ensureAdmin,adminPassword} from './e2e'

test.beforeAll(async({request,baseURL})=>ensureAdmin(request,baseURL))

test('普通用户注册、重新登录、公共页面和移动端偏好设置',async({page,baseURL})=>{
  const errors:string[]=[]
  page.on('pageerror',e=>errors.push(e.message))
  const email='account@example.org',password=randomUUID()
  for(const path of ['/register','/login']){
    await page.goto(path)
    if(path==='/register')await page.locator('input[name="name"]').fill('普通用户')
    await page.locator('input[type="email"]').fill(email)
    await page.locator('input[type="password"]').first().fill(password)
    await page.locator('form button[type="submit"]').click()
    await expect(page).toHaveURL('/')
    await expect(page.locator('a.inbox')).toBeVisible()
    if(path==='/register'){
      expect((await page.request.post('/api/auth/logout',{headers:{Origin:baseURL!},data:{}})).ok()).toBeTruthy()
    }
  }
  await page.setViewportSize({width:375,height:810})
  for(const path of ['/docs','/help','/terms','/privacy','/changelog','/inbox','/settings']){
    await page.goto(path)
    await expect(page.locator('h1').first()).toBeVisible()
    await fit(page)
  }
  await expect(page.getByText(email,{exact:true})).toBeVisible()
  await page.getByTitle('切换主题').click()
  await page.getByTitle('English').click()
  await expect(page.locator('html')).toHaveAttribute('lang','en')
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('lang','en')
  await expect(page.locator('html')).toHaveAttribute('data-theme','dark')
  await expect(page.getByRole('heading',{name:'Account',exact:true})).toBeVisible()
  await fit(page)
  await page.getByTitle('简体中文').click()
  await page.getByTitle('切换主题').click()
  await expect(page.locator('html')).toHaveAttribute('data-theme','light')
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('lang','zh-CN')
  await expect(page.locator('html')).toHaveAttribute('data-theme','light')
  expect(errors).toEqual([])
})

test('管理员检索用户、分组授权并核对成员权限',async({page,request,baseURL})=>{
  const errors:string[]=[]
  page.on('pageerror',e=>errors.push(e.message))
  const headers={Origin:baseURL!}
  const email='roster@example.org'
  const signup=await request.post('/api/auth/register',{headers,data:{email,name:'分页成员',password:randomUUID()}})
  expect(signup.ok()).toBeTruthy()
  const post=(op:string,data:object)=>page.request.post('/api/actions/'+op,{
    headers:{...headers,'Idempotency-Key':randomUUID()},data})
  expect((await page.request.post('/api/auth/login',{headers,
    data:{email:'operator@example.org',password:adminPassword}})).ok()).toBeTruthy()
  const scopes=enabled('support')?['ticket.list']:['admin.users']
  expect((await post('role.save',{name:'审阅组',scopes})).ok()).toBeTruthy()
  await page.goto('/admin?section=users')
  await page.getByRole('searchbox').fill(email)
  await page.getByRole('button',{name:'分页成员'}).click()
  const modal=page.getByRole('dialog')
  await expect(modal).toContainText(email)
  await page.keyboard.press('Escape')
  await page.goto('/admin?section=roles')
  await page.getByRole('button',{name:/成员 · 0/}).click()
  await modal.getByRole('searchbox').fill(email)
  await expect(modal.locator('.list .row')).toHaveCount(1)
  page.once('dialog',d=>d.accept())
  await modal.getByRole('button',{name:'添加成员'}).click()
  await expect(modal.getByRole('button',{name:'移除成员'})).toBeVisible()
  expect((await (await request.get('/api/state')).json()).permissions).toEqual(scopes)
  await page.keyboard.press('Escape')
  await page.setViewportSize({width:360,height:780})
  for(const tab of ['users','roles']){
    await page.goto('/admin?section='+tab)
    await expect(page.locator('h1').first()).toBeVisible()
    await fit(page)
  }
  expect(errors).toEqual([])
})
