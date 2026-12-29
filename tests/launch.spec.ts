import { expect, test } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { enabled, product } from '../src/product'
import { profilePrice } from '../src/site/profiles'
import { sample } from '../src/site/content'
import { fit } from './e2e'

test('首页比较真实文件，语言、主题、FAQ、未登录定价回跳和沙盒付款', async ({page})=>{
  await page.goto('/zh/')
  await expect(page.locator('main h1')).toContainText('图片压缩')
  await expect(page.locator('header')).toContainText(product.brand)
  await expect(page.getByRole('slider')).toHaveValue('48')
  await page.getByRole('slider').press('ArrowRight')
  await expect(page.getByRole('slider')).toHaveValue('49')
  await page.getByTitle('English').click()
  await expect(page.locator('html')).toHaveAttribute('lang','en')
  await page.getByTitle('Toggle theme').click()
  await expect(page.locator('html')).toHaveAttribute('data-theme','dark')
  await page.setViewportSize({width:375,height:812})
  await fit(page)
  const answer=page.locator('main details').first()
  await answer.locator('summary').press('Enter')
  await expect(answer).toHaveAttribute('open','')
  if (!enabled('billing') || product.lifetime) return
  await page.getByRole('link',{name:'See pricing'}).click()
  await page.getByRole('button',{name:'Buy credits'}).first().click()
  await expect(page).toHaveURL('/sign-up?callbackUrl=%2Fpricing')
  await page.getByLabel('Name',{exact:true}).fill('Atlas reader')
  await page.getByLabel('Email',{exact:true}).fill(randomUUID()+'@example.org')
  await page.getByLabel('Password',{exact:true}).fill(randomUUID())
  await page.getByRole('button',{name:'Create account',exact:true}).click()
  await expect(page).toHaveURL('/pricing')
  await page.getByRole('button',{name:'Buy credits'}).first().click()
  await expect(page.getByRole('dialog')).toContainText('Sandbox payment')
  await fit(page)
})

test('无脚本首页显示可核对的示例、当前报价和公开发现入口',async({browser,baseURL})=>{
  const context = await browser.newContext({baseURL,javaScriptEnabled:false,viewport:{width:375,height:800}})
  try {
    const page = await context.newPage()
    for (const [route,lang] of [['/','en'],['/zh/','zh-CN']]) {
      await page.goto(route)
      await expect(page.locator('html')).toHaveAttribute('lang',lang)
      await expect(page.locator('main h1')).toBeVisible()
      await expect(page.locator('[data-block=features] h2')).toHaveCount(3)
      await expect(page.locator('[data-block=faq] details')).toHaveCount(3)
      await expect(page.locator('[data-block=pricing]')).toHaveCount(enabled('billing')?1:0)
      if(enabled('billing')) await expect(page.locator('[data-block=pricing] article').first()).toBeVisible()
      await expect(page.getByRole('contentinfo')).toBeVisible()
      await fit(page)
    }
    await page.goto('/compress')
    await expect(page.getByRole('button',{name:'Choose an image'})).toBeDisabled()
    await expect(page.getByRole('spinbutton')).toBeDisabled()
    await expect(page.locator('main noscript p')).toHaveText('Enable JavaScript to process images on this device.')
    if (enabled('billing') && !product.lifetime) {
      await page.goto('/pricing')
      await expect(page.getByRole('button',{name:'Buy credits'}).first()).toBeDisabled()
      await expect(page.locator('main noscript p')).toBeVisible()
      await expect(page.locator('main noscript p')).toHaveText('Enable JavaScript to place an order.')
    }
    for(const [url,size] of [[sample.original,sample.originalBytes],[sample.optimized,sample.optimizedBytes]] as const){
      const asset=await page.request.get(url)
      expect(asset.ok()).toBe(true)
      expect((await asset.body()).length).toBe(size)
    }
    for (const url of ['/sitemap.xml','/llms.txt']) {
      const body=await (await page.request.get(url)).text()
      expect(body).toContain('/compress')
      expect(body).toContain('/zh/compress')
    }
  } finally {await context.close()}
})

test('本机压缩不传文件，缩放和格式可控，下载是真实的 JPEG', async ({page})=>{
  const sent:string[]=[]
  page.on('request', request=>{
    if (request.method() === 'POST') sent.push(request.url())
  })
  await page.goto('/')
  await page.getByRole('link',{name:'Try the sample'}).click()
  const download=page.getByRole('link',{name:'Download image'})
  await expect(download).toHaveAttribute('download','coast-optimized.webp')
  const preview=page.getByRole('img',{name:'Image comparison'})
  await expect(preview).toBeVisible()
  expect((await preview.boundingBox())!.height).toBeGreaterThan(150)
  await expect(page.getByRole('slider',{name:'Drag to compare before and after'})).toBeVisible()
  await page.getByRole('radio',{name:'JPEG'}).check()
  await page.getByRole('spinbutton').fill('600')
  await expect(page.getByRole('status')).toContainText('600 × 400')
  const output=page.waitForEvent('download')
  await download.click()
  const saved=await output
  expect(saved.suggestedFilename()).toBe('coast-optimized.jpg')
  const contents=readFileSync(await saved.path())
  expect([...contents.subarray(0,3)]).toEqual([255,216,255])
  expect(contents.length).toBeLessThan(sample.originalBytes)
  await page.locator('input[type=file]').setInputFiles({name:'bad-replacement.jpg',mimeType:'image/jpeg',buffer:Buffer.from('bad')})
  await expect(page.getByRole('alert')).toBeVisible()
  await expect(download).toHaveAttribute('download','coast-optimized.jpg')
  await page.getByRole('button',{name:'Remove image'}).click()
  const input=page.locator('input[type=file]')
  await input.setInputFiles({name:'wrong.jpg',mimeType:'image/jpeg',buffer:Buffer.from('not an image')})
  await expect(page.getByRole('alert')).toBeVisible()
  await input.setInputFiles({name:'my-private.jpg',mimeType:'image/jpeg',buffer:readFileSync('public'+sample.original)})
  await expect(download).toHaveAttribute('download','my-private-optimized.jpg')
  expect(sent.filter(url=>!url.endsWith('/api/events'))).toEqual([])
  await page.setViewportSize({width:320,height:760})
  await fit(page)
})

test('保存和应用导出预设，跨语言重读，删除后不重复扣费', async ({page,baseURL})=>{
  test.skip(!!product.lifetime,'永久版需先核验权益')
  const signup = await page.request.post('/api/auth/register',{headers:{Origin:baseURL!},
    data:{name:'Thumbnail',email:randomUUID()+'@example.invalid',password:randomUUID()}})
  expect(signup.ok()).toBe(true)
  const balance=async()=> (await (await page.request.get('/api/state')).json()).data.balance
  const before=await balance()
  await page.goto('/compress')
  await page.getByRole('spinbutton').fill('960')
  await page.getByRole('button',{name:'New',exact:true}).click()
  await page.getByLabel('Profile name').fill('Cover')
  await page.getByRole('button',{name:/^Save (for|profile)/}).click()
  const profile=page.getByRole('button',{name:/^Cover/})
  await expect(profile).toBeVisible()
  await page.goto('/zh/compress')
  await profile.click()
  await expect(page.getByRole('spinbutton')).toHaveValue('960')
  await page.getByRole('button',{name:'删除预设 Cover'}).click()
  await page.getByRole('alertdialog').getByRole('button').last().click()
  await expect(profile).toHaveCount(0)
  expect(await balance()).toBe(before - profilePrice())
})

test('工具入口、帮助主题与预设收费说明一致，手机可切换和搜索',async({page})=>{
  test.skip(!enabled('image-profiles') || !!product.externalApp, '站点没有图片工具')
  await page.goto('/zh/')
  await expect(page.locator('header').getByRole('link',{name:'图片压缩'})).toHaveAttribute('href','/zh/compress')
  await page.setViewportSize({width:375,height:800})
  await page.goto('/help')
  const main=page.getByRole('main')
  await expect(main.getByRole('heading',{name:'Image compression',exact:true})).toBeVisible()
  if(profilePrice()) await expect(main.getByText('Saving a cloud profile uses '+profilePrice()+' credits.',{exact:false})).toBeVisible()
  await main.getByRole('combobox',{name:'Help topics'}).click()
  await page.getByRole('option',{name:'Account and security'}).click()
  await expect(main.getByRole('heading',{name:'Account and security'})).toBeVisible()
  await main.getByRole('searchbox').fill('WebP')
  await expect(main.getByRole('heading',{name:'Which format should I choose?'})).toBeVisible()
  await fit(page)
  await main.getByRole('link',{name:'Open Image compression'}).click()
  await expect(page).toHaveURL('/compress')
})

test('首屏脚本尚未就绪时不能丢掉第一次新建或购买操作', async ({page,baseURL})=>{
  test.skip(!enabled('image-profiles') || !enabled('billing') || !!product.lifetime, '仅适用于按次付费的示例')
  const auth = await page.request.post('/api/auth/register',{headers:{Origin:baseURL!},
    data:{name:'Early click',email:randomUUID()+'@example.invalid',password:randomUUID()}})
  expect(auth.ok()).toBe(true)
  for (const [route, name] of [['/compress','New'],['/pricing','Buy credits']]) {
    let resume!: () => void
    const hold = new Promise<void>(resolve=>{ resume=resolve })
    await page.route('**/*', async r => {
      if (r.request().resourceType()==='script') await hold
      await r.continue()
    })
    const button = page.getByRole('button',{name,exact:true}).first()
    try {
      await page.goto(route,{waitUntil:'commit'})
      await expect(button).toBeVisible()
      await expect(button).toBeDisabled()
    } finally { resume() }
    await button.click()
    if (route==='/compress') await expect(page.getByLabel('Profile name')).toBeVisible()
    else await expect(page.getByRole('dialog')).toContainText('Sandbox payment')
    await page.unrouteAll({behavior:'wait'})
  }
})
