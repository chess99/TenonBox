import { accountMail } from './account-mail.ts'
import { revokeMemberships } from './roles.ts'
import type { User } from '../domain/index.ts'
import { providers } from '../providers/index.ts'
import { check, oauthNames, sandbox, type Input, type Settings, type SelectedRecords } from './model.ts'

export function updateUser(s: SelectedRecords, env: Settings, actor: User, input: Input) {
  check(actor.role === 'admin', '需要管理员权限', 403)
  const user = s.users.find(v => v.id === input.id)
  check(user, '未找到用户', 404)
  check(user.id !== actor.id && user.email !== env.ADMIN_EMAIL?.toLowerCase().trim() &&
    !(sandbox(env) && user.id === s.ownerId), '不能修改自己或站点所有者', 403)
  check(input.disabled !== undefined || input.role !== undefined, '请选择修改内容')
  if (input.role !== undefined) {
    check(input.role === 'admin' || input.role === 'user', '角色无效')
    check(sandbox(env) || input.role !== 'admin' || user.verified, '请先验证用户邮箱')
    user.role = input.role
  }
  if (input.disabled !== undefined) {
    check(typeof input.disabled === 'boolean', '停用状态无效')
    if (input.disabled) s.disabled[user.id] = Date.now()
    else delete s.disabled[user.id]
  }
  if (input.disabled === true || input.role !== undefined) revokeMemberships(s, user.id)
  // 权限边界变化时统一撤销会话、授权和未消费链接。
  s.sessions = s.sessions.filter(v => v.userId !== user.id)
  s.codes = s.codes.filter(v => v.userId !== user.id)
  for (const agent of s.agents) if (agent.userId === user.id) agent.revokedAt ??= Date.now()
  const body = input.disabled === true ? '账户已停用' : input.disabled === false ? '账户已恢复' :
    user.role === 'admin' ? '已授权管理员' : '已移除管理员权限'
  s.domain.timeline.unshift({ id: crypto.randomUUID(), userId: user.id, body, context: { kind: input.disabled === true ? 'account.disabled' : input.disabled === false ? 'account.enabled' : 'account.roleChanged' }, createdAt: Date.now() })
}
export function services(env: Settings) {
  const { payments, models, images } = providers(env)
  function status(id: string, name: string, configured: unknown, testable = false) {
    return { id, name, configured: !!configured, testable: !!configured && testable && !sandbox(env) }
  }
  return [
    status('webhook', 'Webhook', env.NOTIFY_WEBHOOK_URL && env.NOTIFY_SECRET),
    status('wecom', '企业微信', env.WECOM_WEBHOOK_URL),
    status('feishu', '飞书', env.FEISHU_WEBHOOK_URL),
    status('telegram', 'Telegram', env.TELEGRAM_CHAT_ID && env.TELEGRAM_BOT_TOKEN),
    status('email', accountMail(env).provider === 'cloudflare' ? 'Cloudflare Email' : 'Resend', accountMail(env).mode === 'configured', accountMail(env).provider === 'resend'),
    status('google', 'Google OAuth', oauthNames(env).includes('google')),
    status('github', 'GitHub OAuth', oauthNames(env).includes('github')),
    status('stripe', 'Stripe', payments.includes('stripe'), true), // @only billing
    status('paypal', 'PayPal', payments.includes('paypal')), // @only billing
    status('creem', 'Creem', payments.includes('creem')), // @only billing
    status('openai', 'OpenAI', models.includes('openai'), !env.OPENAI_BASE_URL), // @only ai
    status('gemini', 'Gemini', models.includes('gemini'), true), // @only ai
    status('images', 'Image Storage', images), // @only ai
  ]
}

export async function testService(env: Settings, id: unknown) {
  check(services(env).some(v => v.id === id && v.testable), '此服务暂不可测试')
  const endpoints = [
    ['email', 'https://api.resend.com/domains', env.RESEND_API_KEY?.trim()],
    ['stripe', 'https://api.stripe.com/v1/balance', env.STRIPE_SECRET_KEY], // @only billing
    ['openai', 'https://api.openai.com/v1/models', env.OPENAI_API_KEY], // @only ai
    ['gemini', 'https://generativelanguage.googleapis.com/v1beta/models', env.GEMINI_API_KEY], // @only ai
  ]
  const [, url, key] = endpoints.find(([name]) => name === id)!
  check(url && key, '配置不完整')
  const result = await fetch(url, {
    redirect: 'error', signal: AbortSignal.timeout(8000),
    headers: id === 'gemini' ? { 'x-goog-api-key': key } : { authorization: 'Bearer ' + key },
  }).catch(() => null)
  await result?.body?.cancel()
  check(result?.ok, '连接失败，请检查网络、密钥和只读权限', 502)
  return { ok: true }
}
