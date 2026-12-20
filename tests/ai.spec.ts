import {test,expect} from '@playwright/test'
import {randomUUID} from 'node:crypto'
import {readFile} from 'node:fs/promises'
import {enabled,product} from '../src/product'
import {image, posterSamples, posterSamplePath, styles} from '../src/domain/art'
import {fit,ensureAdmin,historySandbox} from './e2e'

test.skip(!enabled('ai') || !enabled('billing'), 'ai 模块未启用')
test.beforeAll(async({request,baseURL})=>ensureAdmin(request,baseURL))

test('访客输入保留，注册、生成、下载和重新打开作品',async({page})=>{
  const errors:string[]=[]
  page.on('pageerror',e=>errors.push(e.message))
  await page.goto('/zh/')
  const prompt=page.locator('#prompt')
  await prompt.fill('潮水来信')
  await page.getByRole('button',{name:'16:9'}).click()
  const create=page.getByRole('button',{name:/生成海报/})
  await create.click()
  await expect(page.locator('input[type="email"]')).toBeVisible()
  if(!page.url().includes('/register'))await page.locator('a[href="/zh/register"]').first().click()
  await page.locator('input[name="name"]').fill('创作者')
  await page.locator('input[type="email"]').fill('reader@example.org')
  await page.locator('input[type="password"]').first().fill(randomUUID())
  await page.locator('form button[type="submit"]').first().click()
  await expect(prompt).toHaveValue('潮水来信')
  await create.click()
  const download=page.waitForEvent('download')
  await page.locator('a[download]').first().click()
  const file=await download
  expect(file.suggestedFilename()).toMatch(/\.svg$/)
  expect(await readFile(await file.path(),'utf8')).toContain('<svg')
  await page.goto('/zh/studio')
  await expect(page.getByText('潮水来信').first()).toBeVisible()
  for(const path of ['/','/studio','/pricing','/billing','/settings',...(enabled('agents')?['/keys']:[]),
    ...(enabled('support')?['/support']:[]),...(enabled('affiliate')?['/rewards']:[])]){
    await page.setViewportSize({width:375,height:810})
    await page.goto('/zh'+path)
    await expect(page.locator(path==='/'?'#prompt':'h1').first()).toBeVisible()
    await fit(page)
  }
  expect(errors).toEqual([])
})

test('两轮对话可重开、删除，已扣积分不会因删除返还',async({page})=>{
  await page.goto('/zh/register')
  await page.locator('input[name="name"]').fill('读者')
  await page.locator('input[type="email"]').fill('chat@example.org')
  await page.locator('input[type="password"]').fill(randomUUID())
  await page.locator('form button[type="submit"]').click()
  await expect(page.locator('#prompt')).toBeVisible()
  await page.goto('/zh/chat')
  let rounds=0
  for(const text of ['写一个春日故事','再帮我取个标题']){
    await page.locator('.composer textarea').fill(text)
    await page.getByTitle('发送',{exact:true}).click()
    await expect(page.locator('.feed article')).toHaveCount(++rounds)
  }
  await page.reload()
  await expect(page.locator('.feed article')).toHaveCount(2)
  await page.getByTitle('删除对话').click()
  await page.getByRole('button',{name:'确认删除'}).click()
  await expect(page.locator('.feed article')).toHaveCount(0)
  const json=await (await page.request.get('/api/state')).json()
  expect(json.data.conversations).toHaveLength(0)
  expect(json.data.balance).toBe(28)
})

test('历史会话翻页、加载更早消息和首轮标题',async({page,baseURL})=>{
  const action=await historySandbox(page,baseURL)
  const {orderId}=await action('billing.checkout',{planId:'spark'})
  await action('billing.pay',{orderId})
  let id:string|undefined
  for(let i=0;i<21;i++){
    const turn=await action('ai.chat',{id,prompt:i?'继续 '+i:'春日序章'})
    id=turn.id
    await action('ai.finish',{taskId:turn.taskId,success:true})
  }
  for(let i=0;i<20;i++)await action('ai.chat',{prompt:'随笔 '+i})
  await page.goto('/zh/chat')
  await page.locator('.chat-history .pager').getByText('下一页').click()
  await page.locator('.chat-history').getByText('春日序章').click()
  await expect(page.locator('.feed article')).toHaveCount(20)
  await expect(page.locator('.feed .bubble').first()).toHaveText('继续 1')
  await page.getByTitle('切换主题').click()
  await page.getByTitle('English').click()
  await page.setViewportSize({width:375,height:810})
  await page.getByRole('button',{name:'Load earlier messages'}).click()
  await expect(page.locator('.feed article')).toHaveCount(21)
  await expect(page.locator('.feed .bubble').first()).toHaveText('春日序章')
  await fit(page)
  await page.reload()
  await expect(page.locator('.chat-room h1')).toHaveText('春日序章')
})

test('失败提示与音频、文本和动画下载',async({page,baseURL})=>{
  const headers={Origin:baseURL!}
  const signup=await page.request.post('/api/auth/register',{headers,
    data:{name:'乐手',email:'media@example.org',password:randomUUID()}})
  expect(signup.ok()).toBeTruthy()
  const action=async(name:string,data:object)=>{
    const res=await page.request.post('/api/actions/'+name,{
      headers:{...headers,'Idempotency-Key':randomUUID()},data})
    expect(res.status(),name).toBe(200)
    return res.json()
  }
  await action('ai.create',{kind:'music',prompt:'暮色'})
  await page.goto('/zh/studio')
  await page.getByTitle('English').click()
  await page.getByText('暮色').click()
  await page.getByRole('button',{name:'Simulate failure'}).click()
  await expect(page.locator('.toast').first()).toContainText('Task failed')
  await expect(page.getByText('Saved to library')).toHaveCount(0)
  for(const [kind,ext] of [['music','wav'],['text','txt'],['video','svg']]){
    const {taskId}=await action('ai.create',{kind,prompt:'春日作品 '+kind})
    await action('ai.finish',{taskId,success:true})
    await page.goto('/studio')
    await page.getByText('春日作品 '+kind).click()
    const dialog=page.getByRole('dialog')
    if(kind==='music')await expect(dialog.locator('audio')).toHaveAttribute('src',/media\.wav$/)
    if(kind==='video')await expect(dialog.locator('img')).toHaveAttribute('src',/media\.svg$/)
    const download=page.waitForEvent('download')
    await dialog.locator('a[download]').click()
    const file=await download
    expect(file.suggestedFilename().endsWith('.'+ext)).toBeTruthy()
    const body=await readFile(await file.path())
    if(kind==='music')expect(body.toString('ascii',0,4)).toBe('RIFF')
    else expect(body.toString()).toContain(kind==='video'?'<animateTransform':'春日作品 text')
  }
})

test('作品库区分下载限流与存储未确认，中英和手机主题下仅刷新本地状态',async({page,baseURL})=>{
  const action=await historySandbox(page,baseURL)
  await action('ai.create',{kind:'video',prompt:'后台交付样例'})
  await page.goto('/zh/studio')
  const state=await page.evaluate(async()=> (await fetch('/api/state')).json())
  state.sandbox=false
  const item=state.data.tasks[0]
  Object.assign(item,{provider:'replicate',progress:'download_throttled'})
  let submissions=0
  await page.route('**/api/state*',route=>route.fulfill({json:state}))
  await page.route('**/api/ai/run',route=>{submissions++;return route.abort()})
  await page.reload()
  await page.getByRole('button',{name:/后台交付样例/}).click()
  await expect(page.getByRole('status').filter({hasText:'作品下载受限'})).toBeVisible()
  await page.getByRole('button',{name:'刷新',exact:true}).click()
  await expect(page.getByText('作品下载受限，将稍后重试下载')).toBeVisible()
  await page.keyboard.press('Escape')
  await page.getByTitle('切换主题').click()
  await page.getByTitle('English').click()
  await page.setViewportSize({width:375,height:810})
  Object.assign(item,{status:'failed',progress:'storage_unconfirmed',error:'媒体生成未完成'})
  await page.reload()
  await page.getByRole('button',{name:/后台交付样例/}).click()
  await expect(page.getByText('File storage was not confirmed.',{exact:false})).toBeVisible()
  await expect(page.getByRole('button',{name:'Retry',exact:true})).toHaveCount(0)
  await fit(page);expect(submissions).toBe(0)
})

test('内置海报按需请求：双语首页正文不重复嵌入 SVG', async ({request}) => {
  test.skip(product.home !== '/','仅用于创作台首页')
  for (const language of [0,1]) {
    const response = await request.get(language ? '/' : '/zh/')
    expect(response.status()).toBe(200)
    const html = await response.text()
    expect(Buffer.byteLength(html)).toBeLessThan(64*1024)
    for (let i=0; i<posterSamples.length; i++) {
      const url=posterSamplePath(i,language)
      expect(html).toContain('src="'+url+'"')
      const asset=await request.get(url)
      expect(asset.headers()['content-type']).toMatch(/image\/svg\+xml/)
      expect(await asset.text()).toBe(image(posterSamples[i][language],styles[i]+':3:4'))
    }
  }
})
