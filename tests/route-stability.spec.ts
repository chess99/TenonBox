import { expect, test, type Locator, type Page } from '@playwright/test'
import { ensureAdmin } from './e2e'

// 在目标会话返回前至少经历一次绘制，避免只断言导航完成后的最终状态。
async function followSlowLink(page: Page, link: Locator, check: () => Promise<void>) {
  const release = Promise.withResolvers<void>()
  const started = Promise.withResolvers<void>()
  await page.route('**/api/session**', async route => {
    started.resolve()
    await release.promise
    await route.continue()
  }, { times: 1 })
  try {
    await link.click()
    await started.promise
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
    await check()
  } finally {
    release.resolve()
  }
}

test('从注册页底部离开时，保留表单和滚动位置，目标页就绪后才滚顶', async ({page}) => {
  await page.setViewportSize({width:375, height:640})
  await page.goto('/zh/sign-up')
  await expect(page.locator('main button[type=submit]')).toBeEnabled()
  await page.evaluate(() => document.fonts.ready)
  const link = page.locator('footer a[href="/zh/privacy"]')
  await link.scrollIntoViewIfNeeded()
  const scroll = await page.evaluate(() => scrollY)
  expect(scroll).toBeGreaterThan(0)
  await followSlowLink(page, link, async () => {
    await expect(page.locator('main h1')).toHaveText('创建账户')
    expect(await page.evaluate(() => scrollY)).toBe(scroll)
  })
  await expect(page.locator('main h1')).toHaveText('隐私条款')
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(0)
  await page.locator('main a[href="#signup-preferences"]').click()
  await expect(page.locator('#signup-preferences')).toBeInViewport()
})

test('切换管理分区时，原分区内容与导航保持一致', async ({page, baseURL}) => {
  await ensureAdmin(page.request, baseURL, page.context())
  await page.goto('/admin/users')
  await expect(page.getByRole('table')).toBeVisible()
  const nav = page.getByRole('navigation', {name: 'Admin navigation'})
  const current = nav.locator('[aria-current=page]')
  await followSlowLink(page, nav.getByRole('link', {name: 'Roles', exact: true}), async () => {
    await expect(page.locator('main h1')).toHaveText('Users')
    await expect(page.getByRole('table')).toBeVisible()
    await expect(current).toHaveText(['Users'])
  })
  await expect(page.locator('main h1')).toHaveText('Roles')
  await expect(current).toHaveText(['Roles'])
})
