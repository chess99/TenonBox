const fail = message => { throw new Error(message) }

async function siteStatus(args) {
  const [alias, ...rest] = args
  if (!/^[a-z][a-z0-9_]{0,31}$/.test(alias ?? '') ||
      !(rest.length === 0 || rest.length === 1 && rest[0] === '--json')) fail('用法 npm run site:status -- <站点别名> [--json]')
  const key = 'TENON_SITE_' + alias.toUpperCase()
  const raw = process.env[key + '_URL'], token = process.env[key + '_TOKEN']
  if (!raw || !token || !URL.canParse(raw)) fail('请设置此站点的 ' + key + '_URL 和 ' + key + '_TOKEN')
  const base = new URL(raw)
  if (base.username || base.password || base.search || base.hash || base.pathname !== '/' ||
      !(base.protocol === 'https:' || base.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(base.hostname)))
    fail('站点须为 HTTPS 源地址（仅本机测试允许 HTTP）')
  let res
  try {
    res = await fetch(new URL('/api/actions/site.health', base), { method: 'POST', redirect: 'error',
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: '{}', signal: AbortSignal.timeout(10_000) })
  } catch { fail('无法连接指定站点，未跟随重定向') }
  if (!res.ok) fail('站点状态读取失败（HTTP ' + res.status + '）；请检查站点与 site.health 授权')
  const data = await res.json()
  if (!data || !['ok','attention'].includes(data.status) || !['production','sandbox'].includes(data.mode) ||
      !Number.isSafeInteger(data.checkedAt) || !data.queues || !Array.isArray(data.alerts)) fail('站点响应格式错误')
  const queues = {}
  for (const k of ['notificationPending','notificationFailed','aiPending','aiLateChecks','aiStorageUnconfirmed','aiFailed24h'])
    if (Number.isSafeInteger(data.queues[k]) && data.queues[k] >= 0) queues[k] = data.queues[k]
  if (!('notificationFailed' in queues) || !('notificationPending' in queues)) fail('站点响应缺少通知统计')
  const sales = {}
  if (data.sales) for (const field of ['pendingOrders','activeSubscriptions','refundsToReview','pendingTasks','pendingApprovals']) {
    if (!Number.isSafeInteger(data.sales[field]) || data.sales[field] < 0) fail('站点响应缺少待处理业务统计')
    sales[field] = data.sales[field]
  }
  return { ok: true, ...(data.sales && {sales}), site: alias, origin: base.origin, mode: data.mode, status: data.status,
    checkedAt: new Date(data.checkedAt).toISOString(), queues, alerts: data.alerts.filter(a => [
      'review_failed_notifications', 'check_ai_timer_and_configuration', 'review_storage_without_resubmitting',
      'review_recent_ai_failures'].includes(a)) }
}

try {
  const args = process.argv.slice(2)
  const result = await siteStatus(args)
  console.log(JSON.stringify(result, null, process.argv.includes('--json') ? undefined : 2))
  if (!result.ok) process.exitCode = 2
} catch (error) {
  const message = error instanceof SyntaxError ? '站点未返回有效 JSON' : error.message
  console.log(JSON.stringify({ ok: false, error: message }))
  process.exitCode = 1
}
