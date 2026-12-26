import type { HttpContext } from '../../../platform/module.ts'
import { product } from '../../../product.ts'
import { sessionDigest, sessionUser } from '../../../platform/auth.ts'
import { permissions } from '../../../platform/roles.ts'
import { read } from '../../../platform/db/select.ts'
import { publicProviders } from '../../../platform/features.ts'
import { enabledEmailOtp } from '../../../platform/identity/otp.ts'
import { check, context, oauthNames, sandbox } from '../../../platform/model.ts'
import { requestSettings, settingsEnabled } from '../../../platform/settings.ts'
import { publicPresentation, readPresentation } from '../../../platform/site-presentation.ts'
import { view } from '../../../domain/index.ts'
import { accessRights, catalogPreview } from './db/selection.ts'

// 独立产品前台只读取当前账户权益与公开报价，不加载后台统计、活动历史或凭据。
export async function accessRoute({path, req, store, env: deployment}: HttpContext) {
  if (path !== '/api/access' || !product.lifetime) return
  check(!req.headers.has('authorization'), '需要浏览器会话', 403)
  const session = await sessionDigest(req)
  const s = await read(store, async q => {
    await q.identity({session})
    const user = sessionUser(q.s,session)
    await catalogPreview(q)
    if (user) await accessRights(q, await q.space(user.id))
    if (settingsEnabled(deployment)) await q.credentials()
  },{workspaces:[]})
  const user = sessionUser(s,session)
  const env = await requestSettings(store,deployment,s)
  const data = view(s.domain,context(s,env,user))
  const plan = data.plans?.find(p => p.id === product.lifetime!.id)
  const providers = publicProviders(s.domain,env)
  const sandboxMode = sandbox(env)
  const checkouts = !plan || providers.salesPaused ? [] : sandboxMode ? ['sandbox'] : (providers.payments ?? []).filter(channel =>
    channel === 'creem' ? providers.creemOneTimePlans?.includes(plan.id)
      : ['wechat','alipay'].includes(channel) ? !!plan.cnyPrice : true)
  return Response.json({
    user, operator:!!user && (user.role==='admin' || !!permissions(s,user)?.length),
    oauth:oauthNames(env), emailOtp:enabledEmailOtp(env),
    sandbox:sandboxMode, plan:plan ?? null, order:data.lifetimeOrder, membership:data.membership,
    salesPaused:providers.salesPaused, checkout:checkouts[0] ?? null, checkouts,
    site:publicPresentation(await readPresentation(store)),
  },{headers:{'cache-control':'private, no-store'}})
}
