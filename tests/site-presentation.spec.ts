import { test, expect } from '@playwright/test'
import { ensureAdmin, fit } from './e2e'
import type { SiteEditor } from '../src/contracts/site-presentation'
import { enabled } from '../src/product'

test('site settings: bilingual edits, stale tab recovery, public SSR and visitor preference', async ({ page, browser, baseURL }) => {
  const errors: string[] = []
  page.on('pageerror', e => errors.push(e.message))
  await ensureAdmin(page.request, baseURL, page.context())
  const headers = { Origin:baseURL! }
  const current = await (await page.request.get('/api/state')).json()
  if (!current.user.verified) {
    const preview = await (await page.request.post('/api/auth/resend', { headers, data:{} })).json()
    expect((await page.request.post('/api/auth/verify', { headers,
      data:{ token:new URL(preview.previewUrl,baseURL).searchParams.get('token') } })).ok()).toBeTruthy()
  }
  const endpoint = '/api/admin/site-presentation'
  const original: SiteEditor = await (await page.request.get(endpoint)).json()
  const guest = await browser.newContext({ baseURL, viewport:{width:375,height:812} })
  const otherTab = await page.context().newPage()
  try {
    await page.goto('/admin/presentation')
    await expect(page.getByRole('heading',{name:'Site settings',exact:true})).toBeVisible()
    await otherTab.goto('/zh/admin/presentation')
    await otherTab.setViewportSize({width:375,height:812})
    await expect(otherTab.getByLabel('站点名称')).toHaveValue(original.values.brand)
    for (const [feature, label] of [['content','博客和案例'], ['showcase','项目目录'], ['ai','AI 对话页'], ['agents','API 控制台']]) {
      await expect(otherTab.getByRole('switch',{name:label})).toHaveCount(enabled(feature) ? 1 : 0)
    }
    await fit(otherTab)
    await page.getByLabel('Site name',{exact:true}).fill('Field Notes')
    await page.getByLabel('Chinese alias (optional)').fill('田间手记')
    await page.getByRole('combobox',{name:'Initial visitor theme'}).click()
    await page.getByRole('option',{name:'Dark',exact:true}).click()
    await page.getByRole('combobox',{name:'Default language for search engines'}).click()
    await page.getByRole('option',{name:'简体中文',exact:true}).click()
    await page.getByLabel('English notice').fill('Friday desk hours')
    await page.getByLabel('Chinese notice').fill('周五值班')
    await page.getByRole('combobox',{name:'Default rows per page'}).click()
    await page.getByRole('option',{name:'20',exact:true}).click()
    await page.getByRole('button',{name:'Save site settings'}).click()
    await expect(page.getByText(/Newly opened pages use these settings/)).toBeVisible()
    await fit(page)
    const guestPage = await guest.newPage()
    await guestPage.goto('/help')
    await expect(guestPage.getByRole('banner').getByRole('link',{name:'Field Notes',exact:true})).toContainText('Field Notes')
    await expect(guestPage.locator('html')).toHaveAttribute('data-theme','dark')
    const response = await guest.request.get('/zh/help')
    expect(await response.text()).not.toContain('Friday desk hours')
    expect((await guest.request.get(endpoint)).status()).toBe(403)
    await guestPage.getByTitle('Toggle theme').click()
    await guestPage.reload()
    await expect(guestPage.locator('html')).toHaveAttribute('data-theme','light')
    await otherTab.getByLabel('站点名称').fill('旧标签的修改')
    await otherTab.getByRole('button',{name:'保存站点设置'}).click()
    await expect(otherTab.getByRole('alert')).toContainText('其他管理员已保存新版本')
    await otherTab.getByRole('button',{name:'载入最新版本'}).click()
    await expect(otherTab.getByLabel('站点名称')).toHaveValue('Field Notes')
    await otherTab.getByRole('combobox',{name:'公告状态'}).click()
    await otherTab.getByRole('option',{name:'公开',exact:true}).click()
    await otherTab.getByRole('button',{name:'保存站点设置'}).click()
    await expect(otherTab.getByText('已保存。新打开的页面会使用这份设置。')).toBeVisible()
    await otherTab.reload()
    await expect(otherTab.getByRole('combobox',{name:'公告状态'})).toHaveText('公开')
    await fit(otherTab)
    for (const [path, name, text] of [['/zh/help','站点公告','周五值班'],['/help','Site notice','Friday desk hours']]) {
      await guestPage.goto(path)
      await expect(guestPage.getByRole('complementary',{name})).toHaveText(text)
      await expect(guestPage.locator('link[hreflang="x-default"]')).toHaveAttribute('href',baseURL+'/zh/help')
      await expect(guestPage.locator('html')).toHaveAttribute('data-theme','light')
      await fit(guestPage)
    }
    expect(errors).toEqual([])
  } finally {
    const current: SiteEditor = await (await page.request.get(endpoint)).json()
    expect((await page.request.post(endpoint, { headers, data:{ revision:current.revision, values:original.values } })).ok()).toBeTruthy()
    await guest.close()
    await otherTab.close()
  }
})

test('已保存的深色外观在脚本加载前后显示同一个主题图标', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('theme', 'dark'))
  for (const [path, width] of [['/help', 1280], ['/zh/sign-in', 375]] as const) {
    await page.setViewportSize({ width, height: 812 })
    const scripts = /\/assets\/.*\.js$/
    let resume!: () => void
    const hold = new Promise<void>(resolve => { resume = resolve })
    await page.route(scripts, async route => {
      await hold
      await route.continue()
    })
    const toggle = page.getByTitle(/^(切换主题|Toggle theme)$/)
    try {
      await page.goto(path, { waitUntil: 'commit' })
      await expect(toggle).toBeDisabled()
      await expect(toggle.locator('.lucide-sun')).toBeVisible()
      await expect(toggle.locator('.lucide-moon')).toBeHidden()
    } finally {
      resume()
    }
    await expect(toggle).toBeEnabled()
    await page.unroute(scripts)
    await expect(toggle.locator('.lucide-sun')).toBeVisible()
    await fit(page)
    await toggle.click()
    await expect(toggle.locator('.lucide-moon')).toBeVisible()
    await expect(toggle.locator('.lucide-sun')).toBeHidden()
    await fit(page)
  }
})
