import { renderMessage } from '../contracts/messages.ts'
import { english } from './server-messages.ts'
import { isChinese } from '../locale.ts'

export type Language = 'en' | 'zh'
// Navigation wins over a browser's preferred language; a Chinese speaker may deliberately visit /.
export function requestLanguage(req: Request): Language {
  const selected = req.headers.get('x-tenon-language')
  if (selected === 'zh' || selected === 'en') return selected
  const ref = req.headers.get('referer')
  if (ref && URL.canParse(ref)) {
    const u = new URL(ref)
    if (u.origin === new URL(req.url).origin && !u.pathname.startsWith('/api/')) return isChinese(u.pathname) ? 'zh' : 'en'
  }
  for (const {name,q} of (req.headers.get('accept-language') ?? '').split(',').map(s => {
    const [name,weight] = s.trim().toLowerCase().split(';')
    return {name:name.split('-')[0],q:weight ? Number(weight.trim().replace(/^q=/,'')):1}
  }).filter(x=>x.q>0 && x.q<=1).sort((a,b)=>b.q-a.q)) {
    if (q && (name==='zh' || name==='en')) return name
  }
  return 'zh' // Existing headless API callers without a locale.
}
const extras: Record<string,string> = {
  '付款已退回，任务取消':'Payment refunded. Task cancelled.',
  '退款请求参数与首次提交不符':'Use the original refund parameters.',
  'R2 文件删除失败':'Could not delete the R2 object.',
  '服务商响应无效':'Invalid provider response.', '站点设置无法读取，请检查配置备份':'Cannot read the site settings. Check your configuration backup.',
  '服务暂时不可用':'Service temporarily unavailable.', '账号或密码错误':'Incorrect email or password.',
  '未获准登录':'Sign-in is not permitted.', '未能完成注册':'Registration could not be completed.',
  '登录未完成':'Sign-in did not complete.', '等待生成超时':'Generation timed out.',
  '生成未完整结束，预占已释放':'Generation was interrupted. Reserved credits were released.',
  '需要有效会话':'A valid session is required.', '生成失败':'Generation failed.',
  '用户名或密码错误':'Incorrect email or password.',
  'PNG 格式无效，需使用 8 位、非交错的灰度或 RGB 图片':'Invalid PNG image. Use an 8-bit non-interlaced grayscale or RGB PNG.',
  '所选模型已停用':'The selected model is no longer enabled.',
  '生成服务暂时不可用':'Generation service is temporarily unavailable.',
  '媒体生成未完成':'Media generation did not complete.',
  '请检查认证与应用的站点地址':'Check the authentication and application site URLs.',
  '企微地址无效':'Invalid WeCom webhook URL.',
  '未知渠道':'Unknown notification channel.',
  '请配置 HTTPS 地址':'Configure an HTTPS endpoint.',
  '通知渠道拒绝请求':'Notification channel rejected the request.',
  '网络异常或响应无效':'Network error or invalid response.',
}
const chinese: Record<string,string> = {
  'Avatar not found':'未找到头像',
  'Invalid category name':'分类名称无效',
  'Editorial access required':'需要内容编辑权限',
  'Method not allowed':'不支持的请求方式',
  'Only administrators can manage the category catalog':'仅管理员可管理分类目录',
  'Invalid category operation':'分类操作无效',
  'Category not found':'未找到分类',
  'Restore the category before renaming it':'请先恢复该分类再重命名',
  'That category name already exists':'该分类名称已存在',
  'Category catalog is full':'分类目录已达上限',
  'Unsupported image format':'不支持的图片格式',
  'Invalid or unsupported still image':'图片格式无效或不支持',
  'Image exceeds the normalized size limit':'转换后的图片超出大小限制',
  'Invalid bot endpoint':'机器人通知地址无效',
}
export function systemText(value: string, lang: Language, fallback: string) {
  const rendered = renderMessage(value, lang)
  if (rendered !== undefined) return rendered
  if (lang === 'zh') return Object.hasOwn(chinese, value) ? chinese[value] : value
  if (Object.hasOwn(chinese, value)) return value
  if (Object.hasOwn(extras, value)) return extras[value]
  if (Object.hasOwn(english, value)) return english[value]
  return fallback
}

export function errorText(message:string,lang:Language,status=400) {
  return systemText(message,lang, ({401:'Sign in to continue.',403:'Permission denied.',404:'Not found.',409:'The record has changed. Refresh before trying again.',429:'Too many requests. Try again later.'} as Record<number,string>)[status] ?? (status>=500?'Service temporarily unavailable.':'The request could not be completed. Check the supplied details.'))
}
type CopyRow = {body?:string; title?:string; error?:string}
export function localizedRows(rows: unknown, type:'timeline'|'notifications'|'tasks',lang:Language) {
  if (!Array.isArray(rows)) return
  for(const row of rows as CopyRow[]) {
    if (type==='tasks') { if (row.error) row.error=errorText(row.error,lang); continue }
    if (row.body) row.body=renderMessage(row.body,lang) ?? row.body
    if (row.title) row.title=renderMessage(row.title,lang) ?? row.title
  }
}
// Operates only on server-authored presentation fields; posts, ticket messages, prompts, and names are untouched.
export function localizedResults(name:string,result:unknown,lang:Language) {
  if (!result || typeof result!=='object') return
  const r=result as Record<string,unknown>
  const ledger = name==='my.ledger' || name==='billing.creditLedger' ? r.items : (name==='state' || name==='workspace.read') ? r.ledger : null
  if (Array.isArray(ledger)) for (const item of ledger)
    if (typeof item.reason === 'string') item.reason = renderMessage(item.reason, lang) ?? item.reason
  if ((name === 'my.rights' || name === 'billing.rights') && Array.isArray(r.items))
    for (const item of r.items) {
      // 会员名称和试用名称来自运营者，不能将其解释成消息。
      if (['grant','expire','refund','revoke'].includes(item.kind) && typeof item.label === 'string')
        item.label = renderMessage(item.label, lang) ?? item.label
    }
  if(name==='delivery.list' && Array.isArray(r.items)) for(const item of r.items) if(typeof item.lastError==='string') item.lastError=systemText(item.lastError,lang,item.lastError)
  for (const k of ['timeline','notifications','tasks'] as const) {
    if(name==='workspace.read' || name==='state') localizedRows(r[k],k,lang)
    if(name==='my.'+k || (k==='timeline' && ['admin.timeline','admin.activity'].includes(name))) localizedRows(r.items,k,lang)
  }
}
