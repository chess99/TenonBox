import { projectPages } from '../contracts/capabilities.ts'
import { DomainError } from '../contracts/messages.ts'
import { moduleStores } from './modules.gen.ts'
import { requestLanguage, errorText } from './request-locale.ts'
import { article, search } from './db/search.ts'
import { showcase as searchShowcase } from './db/search.ts'
import { readOnly } from './db/repo.ts'
import { read, write, reconcile } from './db/select.ts'
import { sql } from 'drizzle-orm'
import { enabled, product } from '../product.ts'
import { permissions } from './roles.ts'
import { publicProviders } from './features.ts'
import { view } from '../domain/index.ts'
import { provider } from '../providers/index.ts'
import { action, identify, permitted } from './actions.ts'
import { finishCredentialUsage } from './actions.ts'
import { services as serviceStatus } from './admin.ts'
import { recordPublicEvent, saveChoices } from './acquisition.ts'
import { auth, sessionDigest, sessionUser } from './auth.ts'
import { check, context, requestOrigin, oauthNames, object, record, sandbox, throttle, type Settings } from './model.ts'
import { requestSettings, settingsEnabled, changeSetting, probeSettingDraft } from './settings.ts'
import { cloudflareAdmin } from './cloudflare-admin.ts'
import { publicPresentation, readPresentation, siteEditor } from './site-presentation.ts'
import { channels, flush } from './outbox.ts'
import { enabledEmailOtp, otpLimitId, OtpRetry } from './identity/otp.ts'
import { InviteDenied } from './identity/control.ts'
import { installLookup, social } from './identity/bridge.ts'
import { adminInvitations } from './identity/control.ts'
import { openapi } from './protocol.ts'
import { HttpError, type RelationalDb } from './storage.ts'
import { avatar } from './avatar.ts'
import type { FileStores } from './media-files.ts'
export type { Settings }

import { browserState, isolated } from './session-state.ts'
import { loadPage } from './page.ts'
export { isolated }

// Select the actual destinations from this request's resolved settings; never queue
// secret URLs in jobs. Scheduled retries independently reload the latest credentials.
function destinations(db:RelationalDb,env:Settings):RelationalDb {
  return db.policy ? {...db,policy:{...db.policy,channels:channels(env)}} : db
}

async function handle(store: RelationalDb, env: Settings, req: Request, address: string, files:FileStores, defer?: (job: Promise<void>) => void): Promise<Response> {
  const deployment = env
  const url = new URL(req.url)
  const path = url.pathname
  if (sandbox(env)) {
    check(['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname), '沙盒仅支持本机访问', 403)
  }
  check(store.mode === (sandbox(env) ? 'sandbox' : 'production'), '数据库环境不匹配', 503)
  installLookup(store,env,req)
  const personalRequest = ((path === '/api/state' || path === '/api/session' || path === '/api/access') && req.headers.has('cookie')) || path.startsWith('/api/actions/affiliate.')
  if (!(path === '/api/session' && url.searchParams.has('page'))) await reconcile(store, personalRequest)
  const origin = requestOrigin(env, url)
  if (req.method === 'POST' && /^\/api\/(account\/avatar$|editorial(?:\/|$)|tickets\/)/.test(path)) {
    check(req.headers.get('origin') === origin,'拒绝跨站请求',403)
    await throttle(store,'file-route:'+address,180)
  }
  if (settingsEnabled(deployment) && /^\/api\/(auth\/delete|account\/avatar|editorial|blog-images|tickets)(?:\/|$)/.test(path)) {
    const effective = await requestSettings(store,deployment)
    if (effective.connectedFiles) files = effective.connectedFiles
  }
  if(path==='/api/account/avatar'||path.startsWith('/api/account/avatar/'))return avatar(store,req,files)
  const http = { store, env, req, path, url, files, defer }
  for (const module of moduleStores) {
    if (!enabled(module.name) || !module.route) continue
    // 普通 JSON 写入统一在同源、限流与解析之后进入 post 钩子。
    if (req.method !== 'GET' && !(req.method === 'POST' && /^\/api\/(editorial|tickets)(?:\/|$)/.test(path))) continue
    const response = await module.route(http)
    if (response) return response
  }
  if (path === '/api/acquisition/preferences') return saveChoices(req,origin)
  if (path === '/api/events') return recordPublicEvent(store,req,origin,Date.now(),()=>throttle(store,'public-events:'+address,90))
  if (req.method === 'GET') {
    const start=/^\/api\/auth\/oauth\/(google|github)$/.exec(path), callback=/^\/api\/identity\/callback\/(google|github)$/.exec(path)
    if(start || callback) {
      await throttle(store,'oauth:'+address,30)
      const effective=await requestSettings(store,deployment)
      return social(destinations(store,effective),effective,req,(start || callback)![1] as 'google'|'github',!!callback)
    }
    if (path === '/api/admin/cloudflare' || /^\/api\/admin\/cloudflare-(email|r2)\/callback$/.test(path))
      return cloudflareAdmin(store, deployment, req)
    if (path === '/api/admin/invitations') return Response.json(await adminInvitations(store,req,'list'))
    if (path==='/ads.txt') {
      const {adsenseId}=await readPresentation(store)
      return new Response(adsenseId?'google.com, '+adsenseId.slice(3)+', DIRECT, f08c47fec0942fa0\n':'', {status:adsenseId?200:404,headers:{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store'}})
    }
    if (['/sitemap.xml', '/robots.txt', '/llms.txt'].includes(path)) {
      const site = publicPresentation(await readPresentation(store))
      const paths = ['/docs', '/changelog', '/privacy', '/terms', '/help', ...projectPages.keys()]
      if (enabled('billing')) paths.push('/pricing')
      if (enabled('showcase') && site.showcaseVisible) paths.push('/showcase')
      if (enabled('content') && site.journalVisible) {
        paths.push('/blog', '/cases')
        for (const post of await readOnly(store, repo => repo.list<{ slug: string }>('posts', sql``, sql`slug`))) paths.push('/blog/' + encodeURIComponent(post.slug))
      }
      const pages = ['/', ...paths.filter(path => path !== product.home)]
      const locales = (path:string) => [origin + path, origin + '/zh' + path]
      if (path === '/robots.txt') {
        const privatePages = ['/admin','/account','/settings','/billing','/keys','/rewards','/studio','/inbox','/verify','/reset','/support','/login','/register','/forgot']
        return new Response(['User-agent: *','Disallow: /api/','Disallow: /_serverFn/', ...privatePages.flatMap(p => [p, '/zh'+p]).map(p => 'Disallow: '+p), 'Sitemap: '+origin+'/sitemap.xml',''].join('\n'),{headers:{'content-type':'text/plain; charset=utf-8'}})
      }
      if (path === '/llms.txt') {
        let guide = ''
        if (enabled('agents')) guide = '\n## Agents\n\n- [Agent guide]('+origin+'/api/agents/SKILL.md)\n'
        return new Response('# '+site.brand+'\n\n## Public pages / 公开页面\n\n'+pages.flatMap(p => locales(p).map((url,i) => '- ['+p+' ('+(i ? 'zh-CN':'en')+')]('+url+')')).join('\n')+'\n'+guide,{headers:{'content-type':'text/plain; charset=utf-8'}})
      }
      const xml = (s:string) => s.replaceAll('&','&amp;').replaceAll('"','&quot;').replaceAll('<','&lt;')
      const entries = pages.flatMap(route => {
        const [en,zh] = locales(route).map(xml)
        const alternates = [['en',en],['zh-CN',zh],['x-default',site.discoveryLocale === 'zh-CN' ? zh : en]].map(([lang,url])=>'<xhtml:link rel="alternate" hreflang="'+lang+'" href="'+url+'"/>').join('')
        return [en,zh].map(url=>'<url><loc>'+url+'</loc>'+alternates+'</url>')
      }).join('')
      return new Response('<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">'+entries+'</urlset>', {headers:{'content-type':'application/xml; charset=utf-8'}})
    }
    if (path === '/api/openapi.json') return openapi()
    if (path === '/api/operations') {
      const actor = await identify(req)
      const state = await read(store, q => q.identity(actor), { workspaces: [] })
      const { user, agent } = actor(state)
      const operations = permitted(state, user, agent)
      if (url.searchParams.get('describe') === 'site')
        return Response.json({siteName:(await readPresentation(store)).brand, operations})
      return Response.json(operations)
    }
    if (enabled('showcase') && path === '/api/showcase') {
      check((await readPresentation(store)).showcaseVisible,'Not found',404)
      const params = url.searchParams
      const query = params.get('query')?.trim()
      const limit = Number(params.get('limit') ?? 12), offset = Number(params.get('offset') ?? 0)
      check(!query || query.length <= 254, '搜索词过长')
      check(Number.isSafeInteger(limit) && limit > 0 && limit <= 50 && Number.isSafeInteger(offset) && offset >= 0,
        '分页参数无效')
      return Response.json(await readOnly(store, repo => searchShowcase(repo, { query, limit, offset }), { global: true }))
    }
    if (enabled('content') && path === '/api/posts') {
      check((await readPresentation(store)).journalVisible,'Not found',404)
      const params = url.searchParams
      const query = params.get('query')?.trim(), category = params.get('category')?.trim()
      const limit = Number(params.get('limit') ?? 25), offset = Number(params.get('offset') ?? 0)
      check(!query || query.length <= 254, '搜索词过长')
      check(!category || category.length <= 40, '分类过长')
      check(Number.isSafeInteger(limit) && limit > 0 && limit <= 100 && Number.isSafeInteger(offset) && offset >= 0,
        '分页参数无效')
      return Response.json(await readOnly(store, repo => search(repo, 'post.list', { query, category, limit, offset }), { global: true }))
    }
    if (enabled('content') && path.startsWith('/api/posts/')) {
      check((await readPresentation(store)).journalVisible,'Not found',404)
      let slug: string
      try { slug = decodeURIComponent(path.slice('/api/posts/'.length)) }
      catch { throw new HttpError(400, '文章路径无效') }
      check(slug && slug.length <= 120, '文章不存在', 404)
      const post = await readOnly(store, repo => article(repo, slug), { global: true })
      check(post, '文章不存在', 404)
      return Response.json(post)
    }
    if (path === '/api/admin/site-presentation') {
      check(sandbox(env) || url.protocol === 'https:', '需要 HTTPS', 403)
      return Response.json(await siteEditor(store, req))
    }
    // Read configuration status only when an interactive administrator opens Services.
    // Do not copy this growing inventory into the general workspace snapshot.
    if (path === '/api/admin/services') {
      check(!req.headers.has('authorization'), '需要浏览器会话', 403)
      const session = await sessionDigest(req)
      const identity = await read(store, q => q.identity({ session }), { workspaces: [] })
      const user = sessionUser(identity, session)
      check(user, '请先登录', 401)
      check(user.role === 'admin', '需要管理员权限', 403)
      return Response.json(serviceStatus(await requestSettings(store, deployment)))
    }
    // 独立产品前台只读取当前账户权益与公开报价，不加载后台统计、活动历史或凭据。
    if (path === '/api/access' && product.lifetime && enabled('billing')) {
      check(!req.headers.has('authorization'), '需要浏览器会话', 403)
      const session = await sessionDigest(req)
      const s = await read(store, async q => {
        await q.identity({session})
        const user = sessionUser(q.s,session)
        await q.catalogPreview()
        if (user) await q.accessRights(await q.space(user.id))
        if (settingsEnabled(deployment)) await q.credentials()
      },{workspaces:[]})
      const user = sessionUser(s,session)
      env = await requestSettings(store,deployment,s)
      const data = view(s.domain,context(s,env,user))
      const plan = data.plans.find(p => p.id === product.lifetime!.id)
      const providers = publicProviders(s.domain,env)
      const sandboxMode = sandbox(env)
      const checkouts = !plan ? [] : sandboxMode ? ['sandbox'] : providers.payments.filter(channel =>
        channel === 'creem' ? providers.creemOneTimePlans.includes(plan.id)
          : ['wechat','alipay'].includes(channel) ? !!plan.cnyPrice : true)
      return Response.json({
        user, operator:!!user && (user.role==='admin' || !!permissions(s,user)?.length),
        oauth:oauthNames(env), emailOtp:enabledEmailOtp(env),
        sandbox:sandboxMode, plan:plan ?? null, order:data.lifetimeOrder, membership:data.membership,
        checkout:checkouts[0] ?? null, checkouts,
        site:publicPresentation(await readPresentation(store)),
      },{headers:{'cache-control':'private, no-store'}})
    }
    check(path === '/api/state' || path === '/api/session', '接口不存在', 404)
    if (path === '/api/session' && url.searchParams.has('page')) {
      const page = url.searchParams.get('page')!
      check(page.startsWith('/') && page.length <= 4096, '无效页面路径')
      return Response.json(await loadPage(store, env, req, page, url.searchParams.get('section') ?? '',
        Number(url.searchParams.get('offset'))), { headers: { 'cache-control': 'private, no-store' } })
    }
    const route = path === '/api/state' ? undefined : url.searchParams.get('route') ?? ''
    return Response.json(await browserState(store, deployment, req, route,
      url.searchParams.get('section') ?? '', Number(url.searchParams.get('offset'))))
  }
  check(req.method === 'POST', '不支持的请求方式', 405)
  const webhook = /^\/api\/payments\/[a-z]+\/webhook$/.test(path)
  const agent = req.headers.has('authorization')
  if (!webhook) {
    const source = req.headers.get('origin')
    check(source === origin || (agent && !source), '拒绝跨站请求', 403)
    check(req.headers.get('content-type')?.split(';')[0].trim().toLowerCase() === 'application/json', '请提交 JSON 数据', 415)
  }
  const identity = path.startsWith('/api/auth/')
  await throttle(store, (identity ? 'auth:' : 'post:') + address, identity ? 40 : 240)
  const authName = identity ? path.slice('/api/auth/'.length) : ''
  if (!identity && path !== '/api/admin/site-presentation' && path !== '/api/admin/cloudflare') env = await requestSettings(store, deployment)
  else if (authName === 'otp/send' || authName === 'otp/verify') {
    await throttle(store,authName+':'+await otpLimitId(env,'ip',address),authName==='otp/send' ? 6 : 15)
    env = await requestSettings(store,deployment)
  }
  else if (authName === 'one-tap' || authName === 'one-tap/challenge') env = await requestSettings(store,deployment)
  else if (['register', 'forgot', 'resend'].includes(authName)) {
    try { env = await requestSettings(store, deployment) }
    catch (error) {
      if (!(error instanceof HttpError) || error.status !== 503) throw error
      // Broken credential configuration must not make password authentication unusable.
      env = { ...deployment, RESEND_API_KEY: undefined }
    }
  }
  store=destinations(store,env)
  const modelRequest = path === '/api/ai/run'
  if (path.startsWith('/api/payments/') || modelRequest) {
    check(enabled(modelRequest ? 'ai' : 'billing'), '该模块未启用', 403)
    check(!agent || webhook, '需要浏览器会话', 403)
    check(!sandbox(env) || path === '/api/payments/cancel', '沙盒不允许调用外部服务', 403)
    const session = await sessionDigest(req)
    if (!webhook) check(sessionUser(await read(store, q => q.identity({ session }), { workspaces: [] }), session), '请先登录', 401)
    return provider(req, env, (fn, target) => write(store, async q => {
      if (!webhook) await q.identity({ session })
      const user = webhook ? null : sessionUser(q.s, session)
      check(webhook || user, '请重新登录', 401)
      if (/^\/api\/payments\/(stripe|creem|paypal|alipay|wechat)\/refund$/.test(path)) check(user?.role === 'admin' && user.verified, '需要已验证的站点管理员', 403)
      await q.provider(user?.id, target)
    }, s => {
      const user = webhook ? null : sessionUser(s, session)
      check(webhook || user, '请重新登录', 401)
      const result = fn(s.domain, context(s, env, user))
      if (target.refundAudit) {
        const o = s.domain.orders.find(o => 'orderId' in target ? o.id === target.orderId : 'reference' in target && o.reference === target.reference)
        const p = o?.reference?.split(':', 1)[0] ?? 'unknown', proof = o?.stripeRefund ?? o?.checkout?.refund
        record(s, user?.id ?? 'system', p + '.refund.' + target.refundAudit, undefined,
          { orderId: o?.id, local: o?.status, channel: proof?.state, requested: !!proof?.request })
      } else if (!/^\/api\/payments\/(stripe|creem|paypal|alipay|wechat)\/refund$/.test(path)) record(s, user?.id ?? 'system', path)
      return result
    }, { workspaces: [] }), address)
  }
  const body = await req.text()
  check(body.length <= 256 * 1024, '请求体过大', 413)
  let input: unknown
  try { input = JSON.parse(body) } catch { throw new HttpError(400, '请求体无法解析') }
  check(object(input), '请提交 JSON 对象')
  for (const module of moduleStores) {
    if (!enabled(module.name) || !module.post) continue
    const response = await module.post({ ...http, store, env }, input)
    if (response) return response
  }
  if (path === '/api/admin/site-presentation') {
    check(sandbox(env) || url.protocol === 'https:', '需要 HTTPS', 403)
    return Response.json(await siteEditor(store, req, input))
  }
  if (path === '/api/admin/cloudflare') return cloudflareAdmin(store, deployment, req, input)
  if (path === '/api/admin/settings/test') return Response.json(await probeSettingDraft(store,deployment,req,input))
  if (path === '/api/admin/settings') return Response.json(await changeSetting(store, deployment, req, input))
  if (identity) {
    check(!agent, '身份接口不接受令牌', 403)
    return auth(store, env, req, authName, input, files)
  }
  check(path.startsWith('/api/actions/'), '接口不存在', 404)
  return Response.json(await action(store, env, req, path.slice('/api/actions/'.length), input,
    req.headers.get('idempotency-key'), req.headers.get('x-preview') === 'true'))
}

export function createApi(db: RelationalDb, env: Settings, options: { files?: FileStores; defer?: (task: Promise<void>) => void } = {}) {
  const { files = {}, defer } = options
  env={...env,fileReadChecks:Object.fromEntries(Object.entries(files).filter(([,storage])=>!!storage).map(([key,storage])=>
    [key,async()=>{ await storage.get(crypto.randomUUID()) }]))}
  const store = isolated(db, env)
  if (store.policy && defer) store.policy.afterCommit = ids => defer(
    flush(store, env, ids).catch(() => { console.error('通知投递等待定时重试') }),
  )
  return async (req: Request, address = 'local') => {
    let response: Response
    const language = requestLanguage(req)
    const scoped = store.policy ? {...store,policy:{...store.policy,language}} : store
    try { response = await handle(scoped, env, req, address, files, defer) }
    catch (error) {
      const known = error instanceof HttpError || (error instanceof Error && 'status' in error &&
        typeof error.status === 'number' && error.status >= 400 && error.status < 500)
      if (!known) console.error('请求处理失败', error instanceof Error ? error.name : 'unknown')
      const otp = new URL(req.url).pathname.startsWith('/api/auth/otp/')
      const retryAfter = otp && error instanceof HttpError && error.status===429 ?
        error instanceof OtpRetry ? error.retryAfter : 60 - Math.floor(Date.now()/1000)%60 : undefined
      response = Response.json({
        error: errorText(error instanceof DomainError ? error.payload : known ? error.message : '服务暂时不可用',language,known ? Number(error.status):500),
        ...(otp && error instanceof InviteDenied && { errorCode:'invitation_required' }),
        ...(retryAfter && { retryAfter }),
      }, { status: known ? Number(error.status) : 500, headers: retryAfter ? {'Retry-After':String(retryAfter)} : undefined })
    }
    if (enabled('agents')) await finishCredentialUsage(store,req).catch(()=>console.warn('Credential usage timestamp unavailable'))
    if (!response.headers.has('cache-control')) response.headers.set('cache-control', 'no-store')
    response.headers.set('x-content-type-options', 'nosniff')
    return response
  }
}
