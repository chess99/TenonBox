import {enabled} from '../src/product'
import {test,expect} from '@playwright/test'
import {randomUUID} from 'node:crypto'
import {fit,ensureAdmin,adminPassword} from './e2e'

test.skip(!enabled('content'), 'content 模块未启用')
test.beforeAll(async({request,baseURL})=>ensureAdmin(request,baseURL))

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
  await page.goto('/zh/blog')
  await page.getByRole('searchbox').fill('版画')
  await page.getByRole('combobox',{name:'分类'}).selectOption({label:'设计'})
  await page.getByText('群山 & 海报',{exact:true}).first().click()
  await expect(page.locator('.markdown strong')).toHaveText('层次')
  for(const path of ['/help','/terms','/cases','/changelog','/privacy']){
    await page.goto('/zh'+path)
    await expect(page.locator('h1').first()).toBeVisible()
    await fit(page)
  }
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
  await page.goto('/zh/blog')
  await page.getByRole('combobox',{name:'分类'}).selectOption({label:'装帧'})
  await expect(page.locator('.blog-line')).toHaveCount(10)
  await page.getByRole('navigation',{name:'博客'}).getByText('下一页').click()
  await expect(page.locator('.blog-line')).toHaveCount(1)
  await page.getByText('印刷手记 0',{exact:true}).click()
  await expect(page.locator('.markdown')).toContainText('校样 0')
  await expect(page.locator('.article-page a[href^="/zh/blog/"]')).toHaveCount(3)
  await page.locator('.article-page a[href^="/zh/blog/"]').first().click()
  await expect(page.locator('.markdown')).toContainText('校样 10')
  await page.goto('/zh/admin?section=posts')
  await page.getByRole('searchbox').fill('serial-0')
  const detail=page.waitForResponse(r=>r.url().endsWith('/api/actions/post.get'))
  await page.locator('.records .row').filter({hasText:'印刷手记 0'}).getByText('编辑').click()
  expect((await (await detail).json()).slug).toBe('serial-0')
  await expect(page.locator('#post-input')).toHaveValue(/校样 0$/)
  await page.locator('#post-input').fill('修订后的校样')
  await page.getByRole('dialog').getByText('发布',{exact:true}).click()
  await expect(page.getByRole('dialog')).toBeHidden()
  await page.setViewportSize({width:375,height:810})
  await page.goto('/zh/blog/serial-0')
  await expect(page.locator('.markdown')).toHaveText('修订后的校样')
  await fit(page)
})
