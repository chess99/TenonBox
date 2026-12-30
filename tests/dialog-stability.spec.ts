import { expect, test } from '@playwright/test'
import { enabled } from '../src/product'
import { ensureAdmin } from './e2e'

test('窄屏用户详情首次切换权益和订单时保持页面和弹窗位置', async ({ page, baseURL }) => {
  test.skip(!enabled('billing'), 'billing disabled')
  await ensureAdmin(page.request, baseURL, page.context())
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto('/zh/admin/users')
  await page.getByTitle('切换主题').click()
  const open = page.getByRole('button', { name: '查看详情' }).first()
  await open.click()
  const dialog = page.getByRole('dialog')
  const tabs = dialog.getByRole('tablist')
  await expect(dialog.locator('.records[aria-busy=false]')).toBeVisible()
  const box = await dialog.boundingBox()
  const bar = await tabs.boundingBox()
  expect(bar).toBeTruthy()

  // 同时挂起首次下载和数据请求，在真正的等待阶段检测外层页面是否被隐藏。
  for (const name of ['权益', '订单']) {
    let release!: () => void
    const hold = new Promise<void>((resolve) => { release = resolve })
    const resources = /\/(?:assets\/[^/]+\.js|api\/actions\/billing\.(?:rights|orders))$/
    await page.route(resources, async route => {
      await hold
      await route.continue()
    })
    try {
      const tab = dialog.getByRole('tab', { name, exact: true })
      await tab.click()
      await expect(tab).toHaveAttribute('aria-selected', 'true')
      await expect(dialog.getByRole('tabpanel').getByRole('status', { name: 'Loading' })).toBeVisible()
      await expect(page.locator('main')).toBeVisible()
      expect(await tabs.boundingBox()).toEqual(bar)
      expect(await dialog.boundingBox()).toEqual(box)
    } finally {
      release()
    }
    await expect(dialog.locator('.records[aria-busy=false]')).toBeVisible()
    await page.unroute(resources)
    expect(await tabs.boundingBox()).toEqual(bar)
    expect(await dialog.boundingBox()).toEqual(box)
    if (name === '权益') {
      await dialog.getByRole('button', { name: '邀请试用' }).click()
      await dialog.locator('.pager').scrollIntoViewIfNeeded()
      expect(await tabs.boundingBox()).toEqual(bar)
    }
  }
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
})
