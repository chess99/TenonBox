import { sql } from 'drizzle-orm'
import { enabled, product } from '../product.ts'
import { view } from '../domain/index.ts'
import { read, reconcile } from './db/select.ts'
import { ensureReferral } from './db/select.ts'
import { publicProviders, visible } from './features.ts'
import { publicAgent } from './actions.ts'
import { accountMail } from './account-mail.ts'
import { sessionDigest, sessionUser } from './auth.ts'
import { requestLanguage, localizedResults } from './request-locale.ts'
import { permissions } from './roles.ts'
import { check, context, oauthNames, sandbox, type Settings } from './model.ts'
import { requestSettings, settingsEnabled, settingsSummary } from './settings.ts'
import { publicPresentation, readPresentation } from './site-presentation.ts'
import { channels } from './outbox.ts'
import { enabledEmailOtp } from './identity/otp.ts'
import { installLookup } from './identity/bridge.ts'
import { policy as registrationPolicy, enabledOneTap } from './identity/control.ts'
import type { RelationalDb } from './storage.ts'

// 沙盒允许本地预览找回链接，禁止两个环境复用同一份账户和会话。
export function isolated(store: RelationalDb, env: Settings): RelationalDb {
  return { ...store, policy: sandbox(env) ? undefined : {
    channels: channels(env), adminEmail: env.ADMIN_EMAIL?.trim().toLowerCase(),
  } }
}

// Start 的服务端加载器与浏览器刷新共用授权和字段白名单。
export async function pageState(db: RelationalDb, env: Settings, req: Request, route: string, section = '', offset = 0) {
  const store = isolated(db, env)
  const url = new URL(req.url)
  if (sandbox(env)) check(['127.0.0.1','localhost','[::1]'].includes(url.hostname), '沙盒仅支持本机访问', 403)
  check(store.mode === (sandbox(env) ? 'sandbox' : 'production'), '数据库环境不匹配', 503)
  installLookup(store, env, req)
  await reconcile(store, true)
  return browserState(store, env, req, route, section, offset)
}

export async function browserState(store: RelationalDb, deployment: Settings, req: Request, route: string | undefined, section: string, offset: number) {
  const url = new URL(req.url)
  const full = route === undefined
  let env = deployment
  check(!req.headers.has('authorization'), '令牌请使用 workspace.read', 403)
  const session = await sessionDigest(req)
  let account: { hasPassword:boolean; providers:string[] } | undefined
  const s = await read(store, async q => {
    const profile = full || route === '/account' || route === '/settings'
    await q.identity({ session }, profile || route === '/admin')
    const user = sessionUser(q.s, session)
    account = undefined
    if (user && profile) {
      const rows = await q.repo.rows(sql`SELECT DISTINCT provider_id FROM identity_accounts WHERE user_id=${user.id} AND provider_id IN ('github','google') ORDER BY provider_id`)
      account = { hasPassword:!!q.s.passwords[user.id], providers:rows.map(r=>String(r.provider_id)) }
    }
    const admin = user?.role === 'admin' && (full || route === '/admin')
    if (settingsEnabled(deployment)) await q.credentials()
    await q.view(user?.id, admin, true,
      Number.isInteger(offset) && Math.abs(offset) <= 840 ? offset * 60000 : 0, route, section)
  }, { workspaces: [] })
  const user = sessionUser(s, session)
  if (user && (full || route === '/rewards') && enabled('affiliate') && !s.domain.referrals.length) {
    const referral = await ensureReferral(store, user.id)
    if (referral) s.domain.referrals.push(referral)
  }
  env = await requestSettings(store, deployment, s)
  const agents = enabled('agents') ? s.agents : []
  const data = view(visible(s.domain), context(s, env, user))
  // 浏览器首屏已包含用户身份。逐项归属及流水关联编号由 my.* 分页查询提供。
  const summary = {
    tasks: data.tasks.map(({ userId, finishedAt, style, ...item }) =>
      item.kind === 'image' || style !== 'alpine:3:4' ? { ...item, style } : item),
    ledger: data.ledger.map(({ userId, sourceId, ...item }) => item),
    submissions: data.submissions.map(({ body, ...item }) => item),
    notifications: (full || route === '/inbox' ? data.notifications : []).map(({ id, read, title, createdAt }) => ({ id, read, title, createdAt })),
    timeline: data.timeline.map(({ id, body, createdAt }) => ({ id, body, createdAt })),
  }
  localizedResults('state',summary,requestLanguage(req))
  const presentation = await readPresentation(store)
  const site = publicPresentation(presentation)
  return {
    site, product: { ...product, brand: site.brand, brandZh: site.brandZh }, user, ...(account && {account}), permissions: permissions(s, user), sandbox: sandbox(env), oauth: oauthNames(env), accountMail: accountMail(env).mode, emailOtpEnabled:enabledEmailOtp(env), registration:registrationPolicy(env), googleOneTapClient:enabledOneTap(env),
    providers: publicProviders(s.domain, env),
    data: {
      ...data, ...summary,
      ...(!enabled('billing') && { plans: [] }),
    },
    agents: agents.filter(v => v.userId === user?.id).map(publicAgent),
    ...((full || route === '/admin') && user?.role === 'admin' && {
      admin: {
        ...(user.verified && (sandbox(env) || url.protocol === 'https:') && { listPageSize: presentation.listPageSize }),
        auth: { invitations:user.verified, resetPassword:user.verified && !!s.passwords[user.id] },
        settings: url.protocol === 'https:' ? settingsSummary(s, deployment, user,requestLanguage(req),env) : undefined,
        roles: s.roleSummary,
      }
    }),
  }
}
