import { randomUUID } from 'node:crypto'
import { test, expect, type Page } from '@playwright/test'
import {openFixture, ensureAdmin, fit } from './e2e'

async function stateAs(page: Page, patch: (state: any) => object) {
  await page.route('**/api/session**', async (route) => {
    const response = await route.fetch()
    const state = await response.json()
    await route.fulfill({ response, json: patch(state) })
  })
}

test('邀请先通过服务端检查，再加载可取消的一键登录；旧账户保留普通 OAuth', async ({ page }) => {
  const wanted = 'fixture-invitation-12345'
  const routeOrder: string[] = []
  const sdk = 'https://accounts.google.com/gsi/client'
  await stateAs(page, (s) => ({
    ...s,
    sandbox: false,
    registration: 'invite',
    oauth: ['google', 'github'],
    googleOneTapClient: 'mock.apps.googleusercontent.com',
  }))
  await page.route('https://**/*', async (route) => {
    if (route.request().url() !== sdk) return route.abort('blockedbyclient')
    routeOrder.push('sdk')
    return route.fulfill({
      contentType: 'application/javascript',
      body: `
      window.google={accounts:{id:{
        initialize(v){if(v.nonce!=='mock-single-use'||v.auto_select!==false)throw Error('bad init');this.callback=v.callback},
        prompt(){window.provideTestCredential=()=>this.callback({credential:'local-id-token'})},
        cancel(){}
      }}};`,
    })
  })
  await page.route('**/api/auth/invitation', async (route) => {
    const { invite } = route.request().postDataJSON()
    routeOrder.push(invite === wanted ? 'valid' : 'invalid')
    await route.fulfill({
      status: invite === wanted ? 200 : 403,
      json: invite === wanted ? { ok: true } : { error: 'invalid invitation' },
    })
  })
  await page.route('**/api/auth/one-tap/challenge', async (route) => {
    routeOrder.push('challenge')
    await route.fulfill({ json: { nonce: 'mock-single-use' } })
  })
  await page.route('**/api/auth/one-tap', async (route) => {
    routeOrder.push('token')
    expect(route.request().postDataJSON()).toEqual({ idToken: 'local-id-token' })
    await route.fulfill({ json: { ok: true } })
  })
  await openFixture(page, '/zh/sign-up')
  const invite = page.getByLabel('邀请码', { exact: false })
  const tap = page.getByRole('button', { name: 'Google 一键登录' })
  await expect(invite).toBeVisible()
  await expect(tap).toBeDisabled()
  await invite.fill('mistyped')
  await tap.click()
  await expect(page.getByRole('alert').filter({ hasText: '邀请码无效' })).toBeVisible()
  expect(routeOrder).toEqual(['invalid'])
  await invite.fill(wanted)
  await tap.click()
  await expect(page.getByText('请在 Google 窗口中继续。', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '取消', exact: true }).click()
  await page.evaluate(() => (window as Window & { provideTestCredential: () => void }).provideTestCredential())
  await expect(tap).toBeEnabled()
  expect(routeOrder).toEqual(['invalid', 'valid', 'challenge', 'sdk'])
  await tap.click()
  await expect(page.getByText('请在 Google 窗口中继续。', { exact: true })).toBeVisible()
  await page.evaluate(() => (window as Window & { provideTestCredential: () => void }).provideTestCredential())
  await page.waitForURL('**/zh/')
  expect(routeOrder).toEqual(['invalid', 'valid', 'challenge', 'sdk', 'valid', 'challenge', 'token'])
  expect(page.url()).not.toContain(wanted)
  await openFixture(page, '/sign-in')
  await expect(page.getByRole('link', { name: 'Continue with Google' })).toHaveAttribute(
    'href',
    '/api/auth/oauth/google',
  )
  await expect(page.getByRole('textbox', { name: 'Invitation code' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Google One Tap' })).toHaveCount(0)
})

test('邀请台只在签发时显示明文，改密先核对重复值并传管理员当前密码', async ({ page, baseURL, browser }) => {
  await ensureAdmin(page.request, baseURL, page.context())
  const buyer = await browser.newContext({ baseURL })
  const email = 'ui-auth-' + randomUUID() + '@example.org'
  let userId: string
  try {
    const result = await buyer.request.post('/api/auth/register', {
      headers: { Origin: baseURL! },
      data: { email, password: randomUUID(), name: 'Reset sample' },
    })
    expect(result.ok()).toBeTruthy()
    userId = (await result.json()).user.id
  } finally {
    await buyer.close()
  }
  await stateAs(page, (s) => ({ ...s, admin: { ...s.admin, auth: { invitations: true, resetPassword: true } } }))
  let row: { id: string; createdAt:number; expiresAt:number; revokedAt?:number; disabledAt?:number; maxUses:number; usedCount:number } | undefined
  let calls = 0
  await page.route('**/api/admin/invitations', (r) =>
    r.fulfill({ json: { items: row ? [row] : [], total: row ? 1 : 0 } }),
  )
  await page.route('**/api/auth/admin/invitations', async (r) => {
    expect(r.request().postDataJSON()).toEqual({ days:7, count:1, maxUses:3 })
    row = { id: 'invitation-1', createdAt: Date.now(), expiresAt:Date.now()+100000,maxUses:3,usedCount:1 }
    await r.fulfill({json:{items:[{...row,invite:'fake-ui-code'}]}})
  })
  await page.route('**/api/auth/admin/invitations/state', async r => {
    const {id,enabled}=r.request().postDataJSON()
    expect(id).toBe(row!.id)
    row!.disabledAt=enabled?undefined:Date.now()
    await r.fulfill({json:{ok:true}})
  })
  await page.route('**/api/auth/admin/invitations/revoke', async (r) => {
    expect(r.request().postDataJSON()).toEqual({ id: row!.id })
    row!.revokedAt = Date.now()
    await r.fulfill({ json: { ok: true } })
  })
  await page.route('**/api/auth/admin/password', async (r) => {
    calls++
    expect(r.request().postDataJSON()).toEqual({
      userId,
      password: 'Operator-current-local-test',
      newPassword: 'Replacement-password-test',
    })
    await r.fulfill({ json: { ok: true } })
  })
  await page.setViewportSize({ width: 390, height: 850 })
  await openFixture(page, '/zh/admin/invitations')
  await page.getByLabel('每个码的名额').fill('3')
  await page.getByRole('button', { name: '签发邀请码' }).click()
  await expect(page.getByText('fake-ui-code', { exact: true })).toBeVisible()
  await fit(page)
  await openFixture(page)
  await expect(page.getByText('invitation-1', { exact: true })).toBeVisible()
  await expect(page.getByText('fake-ui-code', { exact: true })).toHaveCount(0)
  await expect(page.getByText('1 / 3',{exact:true})).toBeVisible()
  await page.getByRole('button',{name:'暂停使用'}).click()
  await expect(page.getByText('已暂停',{exact:true})).toBeVisible()
  await page.getByRole('button',{name:'恢复启用'}).click()
  await expect(page.getByText('可使用',{exact:true})).toBeVisible()
  await page.getByRole('button', { name: '撤销邀请码' }).click()
  await page.getByRole('button', { name: '确认撤销' }).click()
  await expect(page.getByText('已撤销', { exact: true })).toBeVisible()
  await openFixture(page, '/admin/users')
  await page.getByRole('searchbox').fill(email)
  await page.getByRole('button', { name: 'Reset sample' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: 'Reset account password' }).click()
  await dialog.getByLabel('Your administrator password').fill('Operator-current-local-test')
  await dialog.getByLabel('New password for this account').fill('Replacement-password-test')
  const confirm = dialog.getByLabel('Confirm new password')
  await confirm.fill('Incorrect-confirm-password')
  const submit = dialog.getByRole('button', { name: 'Verify and reset password' })
  await submit.click()
  await expect(dialog.getByText('The new passwords do not match.')).toBeVisible()
  expect(calls).toBe(0)
  await confirm.fill('Replacement-password-test')
  await submit.click()
  await expect(dialog.getByRole('status').filter({hasText:'Password changed.'})).toBeVisible()
  expect(calls).toBe(1)
})

test('管理员可显式开启 Google 一键登录，不回显身份服务设置', async ({ page, baseURL }) => {
  await ensureAdmin(page.request, baseURL, page.context())
  let updated = false
  await stateAs(page, (s) => ({
    ...s,
    sandbox: false,
    admin: {
      ...s.admin,
      settings: {
        fields: [
          {
            id: 'GOOGLE_ONE_TAP',
            label: 'Google One Tap',
            service: 'Google',
            source: updated ? 'database' : 'unset',
            configured: updated,
          },
          {
            id: 'GOOGLE_CLIENT_SECRET',
            label: 'Client secret',
            service: 'Google',
            source: 'environment',
            configured: true,
          },
        ],
      },
    },
  }))
  let checkedDraft = false
  await page.route('**/api/admin/settings/test', async route=>{
    expect(route.request().postDataJSON()).toEqual({id:'GOOGLE_ONE_TAP',password:'Operator-current-local-test',value:'true'})
    checkedDraft=true
    await route.fulfill({json:{ok:true,evidence:'configuration'}})
  })
  await page.route('**/api/admin/settings', async (route) => {
    expect(route.request().postDataJSON()).toEqual({
      id: 'GOOGLE_ONE_TAP',
      password: 'Operator-current-local-test',
      value: 'true',
    })
    updated = true
    await route.fulfill({ json: { ok: true } })
  })
  await openFixture(page, '/admin/settings')
  await expect(page.getByText('/api/identity/callback/google', { exact: true })).toBeVisible()
  await expect(page.getByText('Read only', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Set', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('combobox', { name: 'Google One Tap' }).click()
  await page.getByRole('option', { name: 'On', exact: true }).click()
  await dialog.getByLabel('Account password', { exact: true }).fill('Operator-current-local-test')
  await dialog.getByRole('button',{name:'Test draft without saving'}).click()
  await expect(dialog.getByRole('status').filter({hasText:'Draft format checked locally.'})).toBeVisible()
  expect(checkedDraft).toBe(true); expect(updated).toBe(false)
  await dialog.getByRole('button', { name: 'Verify and save' }).click()
  await expect(page.getByText('Setting updated', { exact: true })).toBeVisible()
  expect(updated).toBe(true)
})

test('账户概览可进入设置；OAuth-only 不显示当前密码，初始密码转到邮箱找回',async({page,baseURL})=>{
  await ensureAdmin(page.request,baseURL,page.context())
  await page.goto('/settings')
  await expect(page.getByRole('heading',{name:'Account overview',exact:true})).toBeVisible()
  await expect(page.getByRole('listitem').filter({hasText:'Email and password'})).toBeVisible()
  await page.setViewportSize({width:375,height:812})
  await fit(page)
  await page.getByRole('link',{name:'Manage sign-in methods and password'}).click()
  await expect(page.getByLabel('Current password')).toBeVisible()
  await stateAs(page,s=>({...s,account:{hasPassword:false,providers:['google']}}))
  await openFixture(page, '/zh/settings/security')
  await expect(page.getByRole('heading',{name:'已绑定的登录方式'})).toBeVisible()
  await expect(page.getByRole('listitem').filter({hasText:'Google'})).toHaveCount(1)
  await expect(page.getByLabel('当前密码')).toHaveCount(0)
  await page.getByRole('link',{name:'通过邮箱设置初始密码'}).click()
  await expect(page).toHaveURL(/\/zh\/forgot-password$/)
  await expect(page.getByRole('heading',{name:'找回密码'})).toBeVisible()
  await fit(page)
})

test('认证表单在脚本加载前使用 POST 且不能提交，登录目标不携带凭证', async ({browser,baseURL})=>{
  const noJS=await browser.newContext({baseURL,javaScriptEnabled:false})
  try {
    const p=await noJS.newPage()
    for(const path of ['/sign-in','/zh/sign-up','/reset-password?token=fixture','/zh/forgot-password']) {
      await p.goto(path)
      const form=p.locator('main form')
      await expect(form).toHaveAttribute('method','post')
      await expect(form.locator('button[type=submit]')).toBeDisabled()
    }
  } finally {await noJS.close()}
})

test('密码、One Tap、OAuth 共享本地返回位置，切换语言和注册方式仍保留目标',async({page})=>{
  await stateAs(page,s=>({...s,sandbox:false,oauth:['google','github'],googleOneTapClient:'client.example.invalid'}))
  await page.route('https://accounts.google.com/gsi/client',route=>route.fulfill({
    contentType:'application/javascript',
    body:`window.google={accounts:{id:{initialize(o){this.reply=o.callback},prompt(){this.reply({credential:'test-token'})},cancel(){}}}}`,
  }))
  await page.route('**/api/auth/one-tap/challenge',route=>route.fulfill({json:{nonce:'dummy'}}))
  await page.route('**/api/auth/one-tap',route=>route.fulfill({json:{ok:true}}))
  await openFixture(page, '/zh/sign-in?callbackUrl='+encodeURIComponent('/zh/docs?token=secret'))
  await expect(page.getByRole('link',{name:'用 Google 登录'})).toHaveAttribute('href','/api/auth/oauth/google?lang=zh&callbackUrl=%2Fdocs')
  await page.getByRole('link',{name:'没有账户？免费注册'}).click()
  await expect(page.getByRole('link',{name:'用 GitHub 注册'})).toHaveAttribute('href','/api/auth/oauth/github?lang=zh&callbackUrl=%2Fdocs')
  await page.locator('a[hreflang=en]').first().click()
  await expect(page.getByRole('link',{name:'Continue with Google'})).toHaveAttribute('href','/api/auth/oauth/google?callbackUrl=%2Fdocs')
  await page.getByRole('button',{name:'Google One Tap'}).click()
  await expect(page).toHaveURL(/\/docs$/)
  await openFixture(page, '/zh/sign-in?callbackUrl='+encodeURIComponent('//outside.invalid'))
  await expect(page.getByRole('link',{name:'用 Google 登录'})).toHaveAttribute('href','/api/auth/oauth/google?lang=zh')
})

test('邮箱验证码在沙盒真实建号、返回原页、验证邮箱后可设置初始密码', async ({page})=>{
  const email='sample-'+randomUUID()+'@example.org'
  await page.setViewportSize({width:360,height:800})
  await page.addInitScript(()=>localStorage.setItem('theme','dark'))
  await page.goto('/zh/sign-up?callbackUrl='+encodeURIComponent('/zh/settings/profile?token=discard'))
  await page.locator('input[type="email"]').fill(email)
  await page.getByRole('radio',{name:'邮箱验证码'}).check()
  await expect(page.getByLabel('邮箱',{exact:true})).toHaveValue(email)
  await expect(page.locator('input[type=password]')).toHaveCount(0)
  await page.getByLabel('昵称（可选）').fill('柠檬')
  const issued=page.waitForResponse(r=>r.url().endsWith('/auth/otp/send'))
  await page.getByRole('button',{name:'发送验证码'}).click()
  const {previewCode}=await (await issued).json()
  expect(previewCode).toMatch(/^\d{6}$/)
  await expect(page.getByText('沙盒验证码 '+previewCode)).toBeVisible()
  const input=page.getByLabel('6 位验证码')
  await expect(input).toBeFocused()
  await expect(input).toHaveAttribute('autocomplete','one-time-code')
  await expect(input).toHaveAttribute('inputmode','numeric')
  await expect(page.getByRole('button',{name:/秒后重发/})).toBeDisabled()
  await expect(page.getByRole('button',{name:'验证并登录'})).toBeDisabled()
  await expect(page.locator('html')).toHaveAttribute('data-theme','dark')
  await fit(page)
  await input.fill(previewCode)
  await input.press('Enter')
  await expect(page).toHaveURL('/zh/settings/profile')
  await expect(page.getByText('邮箱已验证',{exact:true})).toBeVisible()
  await expect(page.getByLabel('昵称')).toHaveValue('柠檬')
  await page.getByRole('link',{name:'管理登录方式和密码'}).click()
  await expect(page).toHaveURL('/zh/settings/security')
  await expect(page.getByRole('listitem').filter({hasText:'邮箱验证码'})).toHaveCount(1)
  await expect(page.getByRole('link',{name:'通过邮箱设置初始密码'})).toBeVisible()
  await fit(page)
})

test('邮箱验证码支持粘贴、错误重试、补填邀请，未完成的请求阻止重复提交', async ({page})=>{
  const email='local-test@example.org'
  await stateAs(page,s=>({...s,registration:'invite',sandbox:false,accountMail:'configured',emailOtpEnabled:true}))
  let sends=0, checks=0
  let release!:()=>void
  const hold=new Promise<void>(resolve=>{release=resolve})
  await page.route('**/api/auth/otp/send',async r=>{
    sends++
    expect(await r.request().headerValue('x-tenon-language')).toBe('en')
    expect(r.request().postDataJSON()).toEqual({email})
    await hold
    await r.fulfill({json:{ok:true,previewCode:'112233'}})
  })
  await page.route('**/api/auth/otp/verify',async r=>{
    checks++
    const {otp,invite}=r.request().postDataJSON()
    if(otp!=='025678') return r.fulfill({status:401,json:{error:'Check your code.'}})
    if(!invite) return r.fulfill({status:403,json:{errorCode:'invitation_required',error:'An invitation is required.'}})
    expect(invite).toBe('private-invite')
    return r.fulfill({json:{ok:true}})
  })
  await openFixture(page, '/sign-in?callbackUrl=%2Fdocs')
  const method=page.getByRole('radio',{name:'Email code'})
  await page.getByRole('radio',{name:'Use password'}).press('ArrowRight')
  await expect(method).toBeChecked()
  await expect(page.locator('#auth-invite')).toHaveCount(0)
  const address=page.getByRole('textbox',{name:'Email',exact:true})
  await address.fill('Local-Test@example.org')
  await address.press('Enter')
  await expect(page.getByRole('button',{name:/Sending/})).toBeDisabled()
  await expect(method).toBeDisabled()
  await page.locator('main form').evaluate((form:HTMLFormElement)=>form.requestSubmit())
  release()
  const code=page.getByLabel('6-digit code')
  await expect(code).toBeFocused()
  expect(sends).toBe(1)
  await expect(page.locator('main')).not.toContainText('112233')
  await code.fill('999999')
  await code.press('Enter')
  await expect(page.getByRole('alert')).toHaveText('Check your code.')
  await expect(code).toBeFocused()
  await code.evaluate(el=>{
    const clipboardData=new DataTransfer()
    clipboardData.setData('text/plain','Within 5 minutes enter ０２５-６７８')
    el.dispatchEvent(new ClipboardEvent('paste',{clipboardData,bubbles:true,cancelable:true}))
  })
  await expect(code).toHaveValue('025678')
  await code.press('Enter')
  const invite=page.locator('#auth-invite')
  await expect(invite).toBeFocused()
  await expect(code).toHaveValue('025678')
  await invite.fill('private-invite')
  await invite.press('Enter')
  await expect(page).toHaveURL('/docs')
  await expect(page.locator('main h1')).toHaveText('Documentation')
  expect(checks).toBe(3)
  const storage=await page.evaluate(()=>JSON.stringify([localStorage,sessionStorage]))
  for(const value of ['private-invite',email,'025678']) expect(storage).not.toContain(value)
})

test('验证码冷却按邮箱跨页恢复，异常重发保留原码，修改地址清除旧验证码',async({page})=>{
  const email='retry@example.org'
  await page.clock.install()
  await stateAs(page,s=>({...s,sandbox:false,registration:'invite',accountMail:'configured',emailOtpEnabled:true}))
  let requests=0
  await page.route('**/api/auth/otp/send',async r=>{
    expect(r.request().postDataJSON()).toEqual({email,invite:'invitation'})
    if(++requests===1) return r.fulfill({status:429,headers:{'Retry-After':'30'},json:{error:'请稍后重试。'}})
    if(requests===2) return r.fulfill({status:503,json:{error:'邮件服务不可用。'}})
    await r.fulfill({json:{ok:true,expiresIn:300,retryAfter:60}})
  })
  await openFixture(page, '/zh/sign-up')
  const method=page.getByRole('radio',{name:'邮箱验证码'})
  const address=page.getByRole('textbox',{name:'邮箱',exact:true})
  const submit=page.getByRole('button',{name:'发送验证码'})
  const otp=page.getByLabel('6 位验证码')
  await method.check()
  await address.fill(email)
  await expect(submit).toBeDisabled()
  await page.locator('#auth-invite').fill('invitation')
  await submit.click()
  await expect(page.getByRole('button',{name:/秒后重发/})).toBeDisabled()
  await openFixture(page)
  await method.check()
  await page.locator('#auth-invite').fill('invitation')
  await address.fill(email)
  await expect(page.getByRole('button',{name:/秒后重发/})).toBeDisabled()
  await otp.fill('002334')
  await page.clock.fastForward(31_000)
  expect(await page.evaluate(()=>localStorage.getItem('tenon:login-code:cooldown'))).toBeNull()
  const resend=page.getByRole('button',{name:'重新发送'})
  await resend.click()
  await expect(page.getByRole('alert')).toHaveText('邮件服务不可用。')
  await expect(otp).toHaveValue('002334')
  await resend.click()
  await expect(otp).toHaveValue('')
  await otp.fill('432100')
  await page.clock.fastForward(301_000)
  await expect(page.getByRole('button',{name:'获取新验证码'})).toBeEnabled()
  await expect(otp).toHaveValue('')
  await address.fill('new@example.org')
  await expect(otp).toHaveCount(0)
  await expect(submit).toBeEnabled()
  expect(requests).toBe(3)
})

test('站点关闭验证码或无法发送邮件时不展示验证码登录',async({page})=>{
  for(const flags of [{emailOtpEnabled:false,accountMail:'configured'}, {emailOtpEnabled:true,accountMail:'unavailable'}]){
    await stateAs(page,s=>({...s,...flags,sandbox:false}))
    const state=page.waitForResponse(r=>r.url().includes('/api/session?'))
    await openFixture(page, '/sign-in')
    await state
    await expect(page.getByRole('radio',{name:'Email code'})).toHaveCount(0)
    await expect(page.locator('input[type=password]')).toBeVisible()
  }
})

test('邮箱验证码登录已验证的密码账户，多标签页同步重发冷却并清除失效验证码',async({page,baseURL})=>{
  const email='existing-'+randomUUID()+'@example.org'
  const headers={Origin:baseURL!}
  const created=await page.request.post('/api/auth/register',{headers,data:{email,name:'Reader',password:randomUUID()}})
  expect(created.ok()).toBeTruthy()
  const {user,previewUrl}=await created.json()
  const token=new URL(previewUrl,baseURL).searchParams.get('token')
  expect((await page.request.post('/api/auth/verify',{headers,data:{token}})).ok()).toBeTruthy()
  expect((await page.request.post('/api/auth/logout',{headers,data:{}})).ok()).toBeTruthy()
  const other=await page.context().newPage()
  try {
    for(const tab of [page,other]){
      await tab.goto('/sign-in?callbackUrl=%2Fsettings')
      await tab.getByRole('radio',{name:'Email code'}).check()
      await tab.getByLabel('Email',{exact:true}).fill(email)
    }
    await other.getByRole('button',{name:'I already have a code'}).click()
    const earlier=other.getByLabel('6-digit code')
    await earlier.fill('123456')
    const sent=page.waitForResponse(r=>r.url().endsWith('/auth/otp/send'))
    await page.getByRole('button',{name:'Send code'}).click()
    const {previewCode}=await (await sent).json()
    await expect(other.getByRole('button',{name:/Resend in/})).toBeDisabled()
    await expect(other.getByText(/requested in another tab/)).toBeVisible()
    await expect(earlier).toHaveValue('')
    await expect(other.locator('main')).not.toContainText('Sandbox code')
    await page.getByLabel('6-digit code').fill(previewCode)
    await page.getByRole('button',{name:'Verify and sign in'}).click()
    await expect(page).toHaveURL('/settings')
    const state=await (await page.request.get('/api/state')).json()
    expect(state.user).toMatchObject({id:user.id,name:'Reader',email,verified:true})
    expect(state.account.hasPassword).toBe(true)
  } finally { await other.close() }
})

test('所有者可核对验证码登录状态、未接通发信时的提示与关闭动作',async({page,baseURL})=>{
  await ensureAdmin(page.request,baseURL,page.context())
  let enabled=true
  await stateAs(page,state=>({
    ...state,sandbox:false,accountMail:'unavailable',emailOtpEnabled:false,
    admin:{...state.admin,settings:{cloudflare:false,fields:[{id:'EMAIL_OTP_ENABLED',source:'database',configured:true,
      service:'Email OTP',label:'Enabled (true/false)',enabled}]}},
  }))
  const managed: string[] = []
  page.on('request', req => {
    if (/CloudflareSettings|\/api\/admin\/cloudflare/.test(req.url())) managed.push(req.url())
  })
  await page.route('**/api/admin/settings',async route=>{
    expect(route.request().postDataJSON()).toEqual({id:'EMAIL_OTP_ENABLED',password:'test-password',value:'false'})
    enabled=false
    await route.fulfill({json:{ok:true}})
  })
  await openFixture(page, '/zh/admin/settings')
  await expect(page.getByText('请先配置发信服务。')).toBeVisible()
  await page.getByRole('button',{name:'修改',exact:true}).click()
  const dialog=page.getByRole('dialog')
  const choice=dialog.getByRole('combobox',{name:'邮箱验证码登录'})
  await expect(choice).toContainText('开启')
  await choice.click()
  await page.getByRole('option',{name:'关闭',exact:true}).click()
  await dialog.getByLabel('账户密码').fill('test-password')
  await dialog.getByRole('button',{name:'验证并保存'}).click()
  await expect(dialog).toBeHidden()
  await expect(page.getByText('已关闭',{exact:true})).toBeVisible()
  await expect(page.getByText('请先配置发信服务。')).not.toBeVisible()
  await expect(page.getByRole('region',{name:'Cloudflare Email'})).toHaveCount(0)
  expect(managed).toEqual([])
})

test('切换注册方式时，验证方式选择器留在原位', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto('/zh/sign-up')
  const password = page.getByRole('radio', { name: '使用密码' })
  const code = page.getByRole('radio', { name: '邮箱验证码' })
  await expect(password).toBeEnabled()
  await page.evaluate(() => document.fonts.ready)
  const before = await password.boundingBox()
  await code.click()
  await expect(code).toBeChecked()
  expect(await password.boundingBox()).toEqual(before)
  await password.click()
  await expect(password).toBeChecked()
  expect(await password.boundingBox()).toEqual(before)
})
