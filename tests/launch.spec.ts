import { expect, test } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { product, enabled } from '../src/product'
import { ensureAdmin, fit } from './e2e'

test('品牌首页：区块、双语明暗主题、手机注册并继续原旅程', async ({ page, request, baseURL }) => {
  test.skip(product.home !== '/welcome', '适用于品牌首页预设')
  test.setTimeout(90000)
  await ensureAdmin(request, baseURL)
  const directory = product.preset === 'directory' && enabled('showcase')
  await page.goto('/zh/')
  await expect(page.locator('main h1')).toBeVisible()
  await expect(page.locator('main .launch-kicker').first()).toContainText(product.brand)
  const blocks = product.blocks ?? ['story', 'workflow', 'faq']
  const classes = await page.locator('main > section').evaluateAll(nodes => nodes.map(e => e.className))
  expect(classes).toEqual(['launch-hero', ...blocks.map(b => 'launch-' + (b === 'workflow' ? 'steps' : b))])
  await fit(page)
  await page.getByRole('link', { name: 'EN', exact: true }).click()
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await page.getByTitle('Toggle theme').click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await page.setViewportSize({ width: 375, height: 812 })
  await fit(page)
  if (blocks.includes('faq')) {
    await page.locator('main summary').click()
    await expect(page.locator('main details')).toHaveAttribute('open', '')
  }
  if (directory || enabled('billing')) {
    await page.getByRole('link', { name: directory ? 'Browse the directory' : 'See pricing' }).click()
    await expect(page.locator('h1').first()).toHaveText(directory ? 'Explore' : 'Pricing')
    await fit(page)
    await page.goto('/')
  }
  await page.getByRole('button', { name: directory ? 'Submit my project' : 'Create a free account' }).click()
  await page.getByLabel('Name', { exact: true }).fill('Atlas reader')
  await page.getByLabel('Email', { exact: true }).fill('journey-' + randomUUID() + '@example.org')
  await page.getByLabel('Password', { exact: true }).fill(randomUUID())
  await page.getByRole('button', { name: 'Create account', exact: true }).click()
  await expect(page).toHaveURL(new RegExp((directory ? '/showcase' : enabled('billing') ? '/pricing' : '/settings') + '$'))
  if (directory) {
    await page.getByRole('button', { name: 'Submit a project' }).click()
    await expect(page.getByRole('dialog')).toContainText('Submit and pay')
  } else if (enabled('billing')) {
    await page.getByRole('button', { name: 'Buy credits' }).first().click()
    await expect(page.getByRole('dialog')).toContainText('Sandbox payment')
  }
  await fit(page)
})
