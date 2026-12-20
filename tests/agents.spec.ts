import {enabled} from '../src/product'
import {test,expect} from '@playwright/test'
import {fit,ensureAdmin,historySandbox} from './e2e'

test.skip(!enabled('agents'), 'agents 模块未启用')
test.beforeAll(async({request,baseURL})=>ensureAdmin(request,baseURL))

test('令牌翻页、筛选与撤销最早令牌',async({page,baseURL})=>{
  const action=await historySandbox(page,baseURL)
  for(let i=0;i<101;i++)await action('agent.create',{name:'钥匙 '+i,scopes:['workspace.read']})
  await page.goto('/zh/keys')
  await page.getByTitle('切换主题').click()
  await page.getByTitle('English').click()
  await page.setViewportSize({width:375,height:810})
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
