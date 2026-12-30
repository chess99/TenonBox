import { expect, test } from '@playwright/test'
import { enabled } from '../src/product'
import { ensureAdmin, fit } from './e2e'

test('管理导航、表格和筛选：桌面键盘及小屏', async ({ page, baseURL }) => {
  await ensureAdmin(page.request,baseURL,page.context())
  await page.goto('/admin')
  const nav=page.getByRole('navigation',{name:'Admin navigation'})
  await expect(nav).toBeVisible()
  await expect(nav.locator('[aria-current=page]')).toHaveCount(1)
  await expect(page.getByRole('heading',{name:'Overview',exact:true})).toBeVisible()
  await nav.getByRole('link',{name:'Users',exact:true}).click()
  await expect(page.getByRole('table')).toBeVisible()
  await expect(nav.locator('[aria-current=page]')).toHaveCount(1)
  await expect(nav.locator('[aria-current=page]')).toHaveText('Users')
  await expect(page).toHaveURL('/admin/users')
  await fit(page)

  await page.setViewportSize({width:360,height:800})
  const menu=page.getByRole('button',{name:'Open admin menu'})
  await menu.focus()
  await page.keyboard.press('Enter')
  const dialog=page.getByRole('dialog',{name:'Admin',exact:true})
  await expect(dialog).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(menu).toBeFocused()
  await menu.click()
  const target=enabled('billing')?'Orders':'Roles'
  await dialog.getByRole('link',{name:target,exact:true}).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.getByRole('heading',{name:target,exact:true}).first()).toBeVisible()
  if (enabled('billing')) {
    const status=page.getByRole('combobox',{name:'Filter status'})
    await status.focus()
    await page.keyboard.press('Enter')
    await page.getByRole('option',{name:'Paid',exact:true}).click()
    await expect(status).toContainText('Paid')
    await page.getByRole('searchbox').fill('no-such-payment-for-this-filter')
    await expect(page.getByRole('button',{name:'No matches. Clear filters'})).toBeVisible()
    await expect(page.getByRole('button',{name:'Next page'})).toHaveCount(0)
    await page.getByRole('button',{name:'No matches. Clear filters'}).click()
    await expect(status).toContainText('All statuses')
    await expect(page.getByRole('searchbox')).toHaveValue('')
  }
  await fit(page)
})

test('后台只在切换分区时重读会话，逐字搜索只请求当前列表', async ({page, baseURL}) => {
  await ensureAdmin(page.request, baseURL, page.context())
  const requests: string[] = []
  page.on('request', req => {
    const url = new URL(req.url())
    if (url.pathname === '/api/session') requests.push(url.searchParams.get('page') ?? '')
  })
  await page.goto('/zh/admin/users')
  await expect(page.getByRole('table')).toBeVisible()
  const search = page.getByRole('searchbox')
  const query = 'operator@example.org'
  const filtered = page.waitForResponse(r => r.url().endsWith('/api/actions/admin.accounts') &&
    r.request().postDataJSON().query === query)
  await search.pressSequentially(query, {delay: 15})
  expect((await filtered).status()).toBe(200)
  expect(requests).toEqual([])
  await expect(search).toHaveValue(query)
  await page.getByRole('navigation', {name:'管理导航'}).getByRole('link', {name:'概览', exact:true}).click()
  await expect(page.getByRole('heading', {name:'概览', exact:true})).toBeVisible()
  await expect(page.getByText('注册用户', {exact:true})).toBeVisible()
  expect(requests).toEqual(['/zh/admin'])
})

test('筛选和翻页等待期间，查询栏和分页不移动，旧记录不可操作', async ({page,baseURL}) => {
  await ensureAdmin(page.request,baseURL,page.context())
  const filter = Promise.withResolvers<void>()
  const next = Promise.withResolvers<void>()
  await page.route('**/api/actions/admin.accounts', async route => {
    const {status, offset, limit} = route.request().postDataJSON()
    if (status) await filter.promise
    if (offset) await next.promise
    const items = Array.from({length:limit}, (_,i) => ({
      id:String(offset+i), name:'User '+(offset+i), maskedEmail:'test@example.org',
      verified:!!status, role:'user', createdAt:1700000000000,
    }))
    await route.fulfill({json:{items,total:2*limit}})
  })
  await page.goto('/admin/users')
  const records = page.locator('.records')
  const pager = records.locator('.pager')
  const search = records.getByRole('searchbox')
  const forward = pager.getByTitle('Next page')
  await expect(forward).toBeEnabled()
  await page.evaluate(() => document.fonts.ready)
  const initialPager = await pager.boundingBox()
  const initialSearch = await search.boundingBox()
  await records.getByRole('combobox').click()
  await page.getByRole('option',{name:'Verified',exact:true}).click()
  await expect(records).toHaveAttribute('aria-busy','true')
  expect(await search.boundingBox()).toEqual(initialSearch)
  expect(await pager.boundingBox()).toEqual(initialPager)
  await expect(records.locator('[inert] table')).toBeVisible()
  await expect(forward).toBeDisabled()
  filter.resolve()
  await expect(forward).toBeEnabled()
  await forward.scrollIntoViewIfNeeded()
  const beforeNext = await pager.boundingBox()
  await forward.click()
  await expect(records).toHaveAttribute('aria-busy','true')
  expect(await pager.boundingBox()).toEqual(beforeNext)
  await expect(forward).toBeDisabled()
  next.resolve()
  await expect(pager).toContainText('2 / 2')
  await expect(records.getByRole('button',{name:'User 0',exact:true})).toHaveCount(0)
  await expect(pager.getByTitle('Previous page')).toBeEnabled()
})

test('分区直达、访问拒绝和两个侧栏的选中状态', async ({page,baseURL,browser}) => {
  await ensureAdmin(page.request,baseURL,page.context())
  const response = await page.goto('/zh/admin/users')
  expect(response?.status()).toBe(200)
  await expect(page).toHaveTitle(/^用户 · /)
  expect((await page.request.get('/zh/admin/not-a-section')).status()).toBe(404)
  await page.goto('/zh/settings/profile')
  const nav = page.getByRole('navigation', {name:'账户导航'})
  await expect(nav.locator('[aria-current=page]')).toHaveCount(1)
  await expect(nav.locator('[aria-current=page]')).toHaveText('个人资料')
  await page.setViewportSize({width:375,height:810})
  await page.getByRole('button',{name:'账户导航'}).click()
  await page.getByRole('dialog').getByRole('link',{name:'登录与安全'}).click()
  await expect(page).toHaveURL('/zh/settings/security')
  await fit(page)
  const guest=await browser.newContext({baseURL})
  try {
    const blocked=await guest.request.get('/admin/users',{maxRedirects:0})
    expect(blocked.headers().location).toBe('/sign-in?callbackUrl=%2Fadmin%2Fusers')
  } finally { await guest.close() }
})
