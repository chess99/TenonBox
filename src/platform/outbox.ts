import { accountMail, sendMail, mailTemplate } from './account-mail.ts'
import { readPresentation } from './site-presentation.ts'
import { requestSettings } from './settings.ts'
import { notificationPayload } from './notification-text.ts'
import { access } from './db/repo.ts'
import { write } from './db/select.ts'
import { sql } from 'drizzle-orm'
import { hex, object, sandbox, type Delivery, type Settings } from './model.ts'
import type { RelationalDb } from './storage.ts'

export function channels(env: Settings) {
  const active: string[] = []
  if (sandbox(env)) return active
  if (env.NOTIFY_WEBHOOK_URL && env.NOTIFY_SECRET) active.push('webhook')
  if (env.FEISHU_WEBHOOK_URL) active.push('feishu')
  if (env.WECOM_WEBHOOK_URL) active.push('wecom')
  if (env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID) active.push('telegram')
  if (accountMail(env).mode==='configured' || (env.TENON_SETTINGS_ENABLED==='true' && env.EMAIL_FROM)) active.push('ticket-email')
  return active
}

async function send(store:RelationalDb, job: Delivery, env: Settings) {
  if(job.channel==='ticket-email') {
    // Only committed operator replies; recheck the ticket, workspace and verified owner at delivery.
    // @module support
    const event=job.payload
    if(job.operation!=='ticket.reply' || event?.eventType!=='ticket.reply' || event?.version!==1 || event.facts?.actorRole!=='support')
      return 'Invalid ticket notification'
    const [user]=await access(store,repo=>repo.rows(sql`SELECT u.email, c.value_json FROM users u JOIN tickets t ON t.user_id=u.id
      LEFT JOIN app_config c ON c.key=('contact-locale:' || u.id)
      WHERE t.id=${event.aggregateId} AND t.workspace_id=${event.workspaceId}
        AND u.id<>${event.facts?.actorId ?? ''} AND u.verified=${true} AND u.disabled_at IS NULL`),{workspaces:[]})
    if(!user) return 'Ticket recipient is unavailable'
    const mail=accountMail(await requestSettings(store,env))
    if(mail.mode!=='configured') return 'Email transport is not configured'
    const lang=user.value_json==='"zh"'?'zh':'en'
    const content=mailTemplate(await readPresentation(store),lang,'ticket',new URL(lang==='zh'?'/zh/support':'/support',mail.origin))
    return await sendMail(mail,String(user.email),content,job.id) ? undefined : 'Email was not accepted'
    // @end
    return 'Support email unavailable'
  }
  const { id, operation, createdAt, channel } = job
  const headers = new Headers({ 'content-type': 'application/json' })
  let endpoint = ''
  let body = ''
  if (channel === 'webhook') {
    endpoint = env.NOTIFY_WEBHOOK_URL!
    // 旧队列只保存了空对象，重试沿用旧协议。新事件按白名单签名并投递。
    const event = job.payload
    body = JSON.stringify(event?.version === 1 ? {
      eventId: event.eventId, eventType: event.eventType, workspaceId: event.workspaceId,
      aggregateId: event.aggregateId, occurredAt: event.occurredAt, version: 1,
    } : { id, operation, createdAt })
    const encode = new TextEncoder()
    const key = await crypto.subtle.importKey('raw', encode.encode(env.NOTIFY_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
    const timestamp = String(Math.floor(Date.now() / 1000))
    const mac = await crypto.subtle.sign('HMAC', key, encode.encode(timestamp + '.' + body))
    headers.set('X-Tenon-Timestamp', timestamp)
    headers.set('X-Tenon-Signature', 'sha256=' + hex(mac))
  } else if (channel === 'feishu') {
    endpoint = env.FEISHU_WEBHOOK_URL!
    if (!endpoint.startsWith('https://open.feishu.cn/open-apis/bot/v2/hook/')) return '飞书地址无效'
    body = JSON.stringify(notificationPayload(job, env))
  } else if (channel === 'wecom') {
    endpoint = env.WECOM_WEBHOOK_URL!
    if (!endpoint.startsWith('https://qyapi.weixin.qq.com/cgi-bin/webhook/send?')) return '企微地址无效'
    body = JSON.stringify(notificationPayload(job, env))
  } else if (channel === 'telegram') {
    endpoint = 'https://api.telegram.org/bot' + env.TELEGRAM_BOT_TOKEN + '/sendMessage'
    body = JSON.stringify(notificationPayload(job, env))
  } else return '未知渠道'
  if (!endpoint.startsWith('https://')) return '请配置 HTTPS 地址'
  const result = await fetch(endpoint, { method: 'POST', headers, body, redirect: 'error', signal: AbortSignal.timeout(8000) })
  if (!result.ok || channel === 'webhook') {
    await result.body?.cancel()
    return result.ok ? undefined : 'HTTP ' + result.status
  }
  const value: unknown = await result.json()
  if (object(value) && (channel === 'telegram' ? value.ok === true :
    channel === 'feishu' ? value.code === 0 || value.StatusCode === 0 : value.errcode === 0)) return
  return '通知渠道拒绝请求'
}

export async function flush(store: RelationalDb, env: Settings, committed?: string[]) {
  const active = channels(env)
  if (!active.length || committed?.length === 0) return
  const targeted = committed ? sql`AND id IN (${sql.join(committed.map(id => sql`${id}`), sql`, `)})` : sql``
  const lease = crypto.randomUUID()
  const jobs = await write(store, async q => {
    q.s.deliveries = await q.repo.list('outboxDeliveries', sql`WHERE status='pending' AND next_at<=${q.now} ${targeted}
      AND channel IN (${sql.join(active.map(v => sql`${v}`), sql`, `)}) ORDER BY next_at, created_at, id LIMIT 4`)
  }, s => {
    const list = s.deliveries
    for (const job of list) {
      job.lease = lease
      job.nextAt = Date.now() + 60_000
    }
    return list
  }, { global: true, aggregate: true })
  if (!jobs.length) return
  // 外部副作用严格位于可重试事务之外。租约中断后按相同事件编号重投。
  const results = await Promise.all(jobs.map(async job => ({
    id: job.id, error: await send(store, job, env).catch(() => '网络异常或响应无效'),
  })))
  await write(store, async q => {
    q.s.deliveries = await q.repo.list('outboxDeliveries', sql`WHERE lease=${lease}`)
  }, s => {
    for (const { id, error } of results) {
      const job = s.deliveries.find(v => v.id === id && v.lease === lease)
      if (!job) continue
      delete job.lease
      job.attempts++
      job.lastError = error
      job.status = !error ? 'sent' : job.attempts >= 5 ? 'failed' : 'pending'
      job.nextAt = job.status === 'pending' ? Date.now() + 60_000 * 2 ** (job.attempts - 1) : 0
    }
  }, { global: true })
}
