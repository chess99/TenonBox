import {test,expect} from '@playwright/test'
import {randomUUID} from 'node:crypto'
import {enabled} from '../src/product'
import {openFixture,fit,ensureAdmin,adminPassword} from './e2e'

test.beforeAll(async({request,baseURL})=>ensureAdmin(request,baseURL))

test('普通用户注册、重新登录、公共页面和移动端偏好设置',async({page,baseURL})=>{
  const errors:string[]=[]
  page.on('pageerror',e=>errors.push(e.message))
  const email='account@example.org',password=randomUUID()
  for(const path of ['/sign-up','/sign-in']){
    await page.goto('/zh'+path)
    if(path==='/sign-up')await page.locator('input[name="name"]').fill('普通用户')
    await page.locator('input[type="email"]').fill(email)
    await page.locator('input[type="password"]').first().fill(password)
    await page.locator('form button[type="submit"]').click()
    await expect(page).toHaveURL('/zh/')
    await expect(page.locator('a.inbox')).toBeVisible()
    if(path==='/sign-up'){
      expect((await page.request.post('/api/auth/logout',{headers:{Origin:baseURL!},data:{}})).ok()).toBeTruthy()
    }
  }
  await page.setViewportSize({width:375,height:810})
  for(const path of ['/docs','/help','/terms','/privacy','/changelog','/settings/inbox','/settings/profile']){
    await page.goto('/zh'+path)
    await expect(page.locator('h1').first()).toBeVisible()
    await fit(page)
  }
  const menu = page.getByRole('button',{name:'账户导航'})
  await menu.click()
  await expect(page.getByRole('dialog').getByRole('link',{name:'个人资料'})).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(menu).toBeFocused()
  await expect(page.getByText(email,{exact:true})).toBeVisible()
  await page.getByTitle('切换主题').click()
  await page.getByTitle('English').click()
  await expect(page.locator('html')).toHaveAttribute('lang','en')
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('lang','en')
  await expect(page.locator('html')).toHaveAttribute('data-theme','dark')
  await expect(page.getByRole('heading',{name:'Profile',exact:true})).toBeVisible()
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
  await page.goto('/zh/admin/users')
  await page.getByRole('searchbox').fill(email)
  await expect(page.locator('tbody tr')).toHaveCount(1)
  await page.getByRole('button',{name:'分页成员'}).click()
  const modal=page.getByRole('dialog')
  await expect(modal).toContainText(email)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('button',{name:'分页成员'})).toBeFocused()
  await page.goto('/zh/admin/roles')
  await page.getByRole('button',{name:'新建权限组'}).click()
  const roleScopes=(await (await page.request.get('/api/state')).json()).permissions
  expect((await modal.locator('input[name=scope]').evaluateAll(nodes=>nodes.map(n=>(n as HTMLInputElement).value))).sort())
    .toEqual(roleScopes.sort())
  await expect(modal.locator('input[value="site.health"]')).toBeVisible()
  await page.keyboard.press('Escape')
  await page.getByRole('button',{name:/成员 · 0/}).click()
  await modal.getByRole('searchbox').fill(email)
  await expect(modal.locator('.list .row')).toHaveCount(1)
  await modal.getByRole('button',{name:'添加成员'}).click()
  await page.getByRole('alertdialog').getByRole('button',{name:'确认',exact:true}).click()
  await expect(modal.getByRole('button',{name:'移除成员'})).toBeVisible()
  expect((await (await request.get('/api/state')).json()).permissions).toEqual(scopes)
  await modal.getByRole('button',{name:'移除成员'}).click()
  await page.getByRole('alertdialog').getByRole('button',{name:'确认',exact:true}).click()
  await expect(modal.getByRole('button',{name:'添加成员'})).toBeVisible()
  expect((await (await request.get('/api/state')).json()).permissions).toEqual([])
  await page.keyboard.press('Escape')
  await page.setViewportSize({width:360,height:780})
  for(const tab of ['users','roles']){
    await page.goto('/zh/admin/'+tab)
    await expect(page.locator('h1').first()).toBeVisible()
    await fit(page)
  }
  expect(errors).toEqual([])
})

test('管理员服务状态按需加载，不进入普通首屏，支持中英界面', async ({page,baseURL})=>{
  expect((await page.request.post('/api/auth/login',{headers:{Origin:baseURL!},
    data:{email:'operator@example.org',password:adminPassword}})).ok()).toBeTruthy()
  let inventoryRequests=0
  page.on('request',request=>{if(new URL(request.url()).pathname==='/api/admin/services')inventoryRequests++})
  await page.goto('/admin')
  await expect(page.getByRole('heading',{name:'Overview',exact:true})).toBeVisible()
  expect(inventoryRequests).toBe(0)
  for(const [prefix,language,find,mail] of [
    ['', 'en', 'Find a service', 'Account email unavailable or local preview only'],
    ['/zh', 'zh', '搜索服务', '账户邮件不可用或仅本地预览'],
  ]){
    const response=page.waitForResponse(res=>new URL(res.url()).pathname==='/api/admin/services')
    await page.goto(prefix+'/admin/services')
    expect((await response).ok(), language).toBeTruthy()
    await page.getByRole('searchbox',{name:find}).fill('Resend')
    await expect(page.getByText(mail,{exact:true})).toBeVisible()
  }
  expect(inventoryRequests).toBe(2)
})

test('account mail guidance follows capability in Chinese and English', async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 375, height: 810 })
  await page.goto('/zh/forgot-password')
  await expect(page.getByText('沙盒仅提供本地链接，不会发送邮件。')).toBeVisible()
  const headers = { Origin: baseURL! }
  const result = await page.request.post('/api/auth/register', {
    headers, data: { email: 'mail-guidance@example.org', name: 'Mail guidance', password: randomUUID() },
  })
  expect(result.ok()).toBeTruthy()
  await page.goto('/zh/settings/profile')
  await expect(page.getByRole('button', { name: '生成本地验证链接' })).toBeVisible()
  await page.route('**/api/session?*', async route => {
    const response = await route.fetch()
    await route.fulfill({ response, json: { ...await response.json(), accountMail: 'unavailable' } })
  })
  await openFixture(page)
  await expect(page.getByText(/本站暂未启用账户邮件/)).toBeVisible()
  await expect(page.getByRole('button', { name: '生成本地验证链接' })).toHaveCount(0)
  await page.getByTitle('English').click()
  await expect(page.getByText(/Account email is unavailable/)).toBeVisible()
  await fit(page)
  expect((await page.request.post('/api/auth/logout', { headers, data: {} })).ok()).toBeTruthy()
  await openFixture(page, '/sign-in')
  await expect(page.getByText(/Account email is unavailable/)).toBeVisible()
  await expect(page.getByRole('link', { name: 'Forgot password?' })).toHaveCount(0)
  await openFixture(page, '/forgot-password')
  await expect(page.getByText(/Existing valid links still work/)).toBeVisible()
  await expect(page.locator('form')).toHaveCount(0)
  await page.getByTitle('简体中文').click()
  await expect(page.getByText(/已有且未过期的链接仍可使用/)).toBeVisible()
  await fit(page)
})


test('OAuth failure on the login page is generic, localized, and keeps sign-in available', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 })
  await page.route('**/api/session?*', async route => {
    const response = await route.fetch()
    await route.fulfill({ response, json: { ...await response.json(), oauth: ['google'] } })
  })
  await openFixture(page, '/zh/sign-in?error=oauth&error_description=provider-private-details&next=https://example.invalid')
  const alert = page.getByRole('main').getByRole('alert')
  await expect(alert).toHaveText('第三方登录未完成。请重试，或用邮箱和密码登录。')
  await expect(page.locator('body')).not.toContainText('provider-private-details')
  await expect(page.getByRole('button', { name: '登录', exact: true })).toBeVisible()
  await expect(page.getByRole('link', { name: '用 Google 登录' })).toHaveAttribute('href', '/api/auth/oauth/google?lang=zh')
  await fit(page)
  await page.getByTitle('English').click()
  await expect(alert).toHaveText('Third-party sign-in didn’t complete. Try again or log in with your email and password.')
  await expect(page.getByRole('button', { name: 'Log in', exact: true })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Continue with Google' })).toHaveAttribute('href', '/api/auth/oauth/google')
  await fit(page)
  await openFixture(page, '/sign-in?error=provider-private-details')
  await expect(alert).toHaveCount(0)
  await expect(page.locator('body')).not.toContainText('provider-private-details')
  await openFixture(page, '/sign-up?error=oauth')
  await expect(alert).toHaveCount(0)
})

test('login errors follow the current site language without relying on Referer or browser locale',async({page})=>{
  await page.setExtraHTTPHeaders({'Accept-Language':'zh-CN'})
  for(const [path,language,message] of [['/sign-in','en','Incorrect email or password.'],['/zh/sign-in','zh','账号或密码错误']]) {
    await page.goto(path)
    await page.locator('input[type="email"]').fill('nonexistent-'+randomUUID()+'@example.invalid')
    await page.locator('input[type="password"]').fill('Test-password-12345')
    const response=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/auth/login')
    await page.locator('form button[type="submit"]').click()
    const failed=await response
    expect(failed.ok()).toBe(false)
    expect(await failed.request().headerValue('x-tenon-language')).toBe(language)
    expect((await failed.json()).error).toBe(message)
    await expect(page.getByText(message,{exact:true})).toBeVisible()
  }
})

test('Markdown 文档目录与查找、双语无脚本隐私表单',async({page,browser,baseURL})=>{
  await page.goto('/docs')
  await expect(page.getByRole('heading',{name:'Documentation',exact:true})).toBeVisible()
  const toc=page.getByRole('navigation',{name:'On this page'})
  await expect(toc.getByRole('link',{name:'Account settings'})).toHaveAttribute('href','#account-settings')
  if (enabled('image-profiles')) await expect(toc.getByRole('link',{name:'Start here'})).toHaveAttribute('href','#start-here')
  else await expect(page.locator('main a[href="/compress"]')).toHaveCount(0)
  await page.getByRole('searchbox',{name:'Search this page'}).fill('sign-in methods')
  await expect(toc.getByRole('link')).toHaveCount(1)
  await expect(page.getByRole('link',{name:'sign-in methods',exact:true})).toHaveAttribute('href','/settings/security')
  await page.getByRole('searchbox',{name:'Search this page'}).fill('does-not-exist-426')
  await expect(page.getByRole('status')).toHaveText('No matching sections.')
  const ctx=await browser.newContext({baseURL,javaScriptEnabled:false})
  try {
    const nojs=await ctx.newPage();await nojs.goto('/zh/privacy')
    await expect(nojs.getByRole('heading',{name:'隐私条款',exact:true})).toBeVisible()
    await expect(nojs.getByRole('navigation',{name:'本页目录'}).getByRole('link',{name:'账户与使用记录'})).toBeVisible()
    await nojs.getByRole('group',{name:'注册来源统计'}).getByRole('radio',{name:'关闭'}).check()
    await nojs.getByRole('button',{name:'保存本浏览器的选择'}).click()
    await expect(nojs).toHaveURL('/zh/privacy')
    await expect(nojs.getByRole('group',{name:'注册来源统计'}).getByRole('radio',{name:'关闭'})).toBeChecked()
  } finally{await ctx.close()}
})

test('公开页复用 SSR 数据，私有页直接渲染有效会话并隔离缓存', async ({ page, baseURL }) => {
  const views: string[] = []
  page.on('request', request => {
    if (['/api/state', '/api/session'].includes(new URL(request.url()).pathname)) views.push(request.url())
  })
  const publicPage = await page.goto('/zh/docs')
  expect(publicPage?.headers()['cache-control']).toContain('s-maxage')
  await page.getByRole('searchbox', { name: '搜索本页' }).fill('文档')
  await expect(page.getByRole('searchbox', { name: '搜索本页' })).toHaveValue('文档')
  expect(views).toEqual([])
  const redirect = await page.request.get('/zh/admin/users?token=hidden', {maxRedirects:0})
  expect(redirect.status()).toBe(307)
  expect(redirect.headers().location).toBe('/zh/sign-in?callbackUrl=%2Fadmin%2Fusers')
  expect(redirect.headers()['cache-control']).toContain('no-store')
  expect((await page.request.get('/fr/docs')).status()).toBe(404)
  await ensureAdmin(page.request, baseURL, page.context())
  const account = await page.goto('/zh/settings')
  expect(account?.headers()['cache-control']).toContain('no-store')
  const html = await account!.text()
  expect(html).toContain('账户概览')
  expect(html).toContain('operator@example.org')
  expect(html).not.toContain('id="auth-title"')
  expect(views).toEqual([])
  await page.goto('/zh/settings/profile?panel=general#profile')
  await page.getByTitle('English').click()
  await expect(page).toHaveURL('/settings/profile?panel=general#profile')
  await expect(page.locator('html')).toHaveAttribute('lang','en')
  expect(views.map(url => new URL(url).searchParams.get('page'))).toEqual(['/settings/profile'])
})

test('跨页的资料与密码表单独立提交，重复点击不会发出第二份请求', async ({page, baseURL}) => {
  const user = {email:randomUUID()+'@example.invalid', name:'Form test', password:randomUUID()}
  const signup = await page.request.post('/api/auth/register',{headers:{Origin:baseURL!},data:user})
  expect(signup.ok()).toBe(true)
  await page.goto('/settings/profile')
  let release!: () => void
  const hold = new Promise<void>(resolve => { release = resolve })
  let saves = 0
  await page.route('**/api/actions/account.update', async route => {
    saves++
    await hold
    await route.continue()
  })
  const profile = page.getByRole('button',{name:/\bSave$/})
  const password = page.getByRole('button',{name:'Update password',exact:true})
  await expect(profile).toBeDisabled()
  await page.getByRole('textbox',{name:'Name',exact:true}).fill('New name')
  await profile.click()
  try {
    await expect(profile).toBeDisabled()
    await profile.evaluate((button: HTMLButtonElement) => button.form!.requestSubmit())
    await page.getByRole('link',{name:'Security',exact:true}).click()
    await expect(page).toHaveURL('/settings/security')
    await expect(password).toBeEnabled()
    await page.getByLabel('Current password', {exact:true}).fill(user.password)
    await page.getByLabel('New password', {exact:true}).fill(randomUUID())
    const saved = page.waitForResponse(response => response.url().endsWith('/api/actions/account.password'))
    await password.click()
    expect((await saved).ok()).toBe(true)
    await page.getByRole('link',{name:'Profile',exact:true}).click()
    await expect(profile).toBeDisabled()
  } finally { release() }
  await expect(page.getByTitle('New name')).toBeVisible()
  await expect(page.getByRole('textbox',{name:'Name',exact:true})).toHaveValue('New name')
  await expect(profile).toBeDisabled()
  await page.getByRole('textbox',{name:'Name',exact:true}).fill('Other name')
  await expect(profile).toBeEnabled()
  expect(saves).toBe(1)
})
