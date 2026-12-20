import { useEffect, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { enabled } from '../product'
import { Modal, useUi } from './common'
import { Button } from '../components/ui/button'
import site from './site.json'

const analytics = /^(?=.{3,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(
  site.analyticsDomain,
)
const chat = enabled('support') && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(site.crispWebsiteId)
const key = 'services-v1:' + site.analyticsDomain + ':' + site.crispWebsiteId
const publicPages = [
  '/',
  '/blog',
  '/showcase',
  '/cases',
  '/pricing',
  '/help',
  '/docs',
  '/terms',
  '/privacy',
  '/changelog',
]
const defaults = { analytics: false, chat: false }

function readChoice() {
  if (typeof localStorage === 'undefined') return defaults
  try {
    const record = JSON.parse(localStorage.getItem(key) || '{}')
    return { analytics: analytics && record.analytics === true, chat: chat && record.chat === true }
  } catch {
    return defaults
  }
}

export function Footer() {
  const { path, t, state } = useUi()
  const [consent, set] = useState(defaults),
    [draft, edit] = useState(consent)
  const [modal, open] = useState<'settings' | 'chat' | ''>('')
  const count = path.startsWith('/blog/') ? '/blog' : path
  useEffect(() => {
    set(readChoice())
    const sync = (event: StorageEvent) => {
      if (!event.key || event.key === key) {
        set(readChoice())
        open('')
      }
    }
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [])
  useEffect(() => {
    if (!analytics || !consent.analytics || !publicPages.includes(count)) return
    // 不发送查询串、用户标识、文章路径、来源地址或 Cookie。
    const controller = new AbortController()
    void fetch('https://plausible.io/api/event', {
      method: 'POST',
      referrerPolicy: 'no-referrer',
      credentials: 'omit',
      redirect: 'error',
      headers: { 'Content-Type': 'text/plain' },
      signal: controller.signal,
      body: JSON.stringify({ domain: site.analyticsDomain, name: 'pageview', url: location.origin + count }),
    }).catch(() => {})
    return () => controller.abort()
  }, [consent.analytics, count])
  function save(choice: typeof defaults) {
    try {
      localStorage.setItem(key, JSON.stringify(choice))
    } catch {
      /* 禁用存储时仅保留当前页面的选择 */
    }
    set(choice)
    open('')
  }
  if (path === '/' || path === '/chat') return null
  return (
    <footer data-ui="modern" className="mx-auto flex max-w-[1064px] flex-wrap items-center gap-x-6 gap-y-4 border-t border-border px-[22px] pt-6 pb-8 text-sm text-muted-foreground [&>a:hover]:text-accent-foreground">
      <b className="mr-auto text-base font-bold tracking-tight text-foreground max-[720px]:w-full">{state.site.brand}</b>
      <Link to="/help">{t('帮助中心', 'Help')}</Link>
      {enabled('content') && <Link to="/cases">{t('应用案例', 'Use cases')}</Link>}
      <Link to="/changelog">{t('更新日志', 'Changelog')}</Link>
      <Link to="/privacy">{t('隐私条款', 'Privacy')}</Link>
      <Link to="/terms">{t('服务约定', 'Terms')}</Link>
      {(analytics || chat) && (
        <Button variant="ghost" size="sm"
          className="px-1"
          onClick={() => {
            edit(consent)
            open('settings')
          }}
        >
          {t('隐私设置', 'Privacy settings')}
        </Button>
      )}
      {chat && (
        <Button variant="ghost" size="sm"
          className="px-1"
          onClick={() => {
            edit(consent)
            open(consent.chat ? 'chat' : 'settings')
          }}
        >
          {t('在线客服', 'Live chat')}
        </Button>
      )}
      {modal === 'settings' && (
        <Modal title={t('隐私设置', 'Privacy settings')} close={() => open('')}>
          {analytics && (
            <label data-ui="modern" className="flex items-start gap-3 font-semibold">
              <input
                type="checkbox" className="mt-1 size-4 shrink-0 accent-primary"
                checked={draft.analytics}
                onChange={(e) => edit({ ...draft, analytics: e.target.checked })}
              />
              <span>
                Plausible
                <small data-ui="modern" className="mt-1 block text-sm leading-relaxed font-normal text-muted-foreground">
                  {t(
                    '允许向 Plausible 发送公开页面的访问计数。请求会经过其网络，包含浏览器信息和 IP 地址。',
                    'Allow public page views to be sent to Plausible. Requests expose your browser and IP address.',
                  )}
                </small>
              </span>
            </label>
          )}
          {chat && (
            <label data-ui="modern" className="flex items-start gap-3 font-semibold">
              <input
                type="checkbox" className="mt-1 size-4 shrink-0 accent-primary"
                checked={draft.chat}
                onChange={(e) => edit({ ...draft, chat: e.target.checked })}
              />
              <span>
                Crisp
                <small data-ui="modern" className="mt-1 block text-sm leading-relaxed font-normal text-muted-foreground">
                  {t(
                    '允许在打开在线客服时连接 Crisp。它会接收浏览器信息、IP 地址和你发送的消息，并可能使用本地存储。',
                    'Allow Crisp to connect when you open live chat. It receives your browser information, IP address and messages and may use local storage.',
                  )}
                </small>
              </span>
            </label>
          )}
          <small data-ui="modern" className="mt-1 block text-sm leading-relaxed font-normal text-muted-foreground">
            {t(
              '可随时更改选择。撤销仅阻止后续连接，已发送的数据不会被自动删除。',
              'You can change your choices anytime. Withdrawal stops future connections and does not erase previously sent data.',
            )}
          </small>
          <div data-ui="modern" className="flex flex-wrap items-center gap-2">
            <Button variant="outline" onClick={() => save(defaults)}>{t('全部关闭', 'Disable all')}</Button>
            <Button variant="secondary" onClick={() => save(draft)}>
              {t('保存选择', 'Save choices')}
            </Button>
          </div>
        </Modal>
      )}
      {modal === 'chat' && consent.chat && chat && (
        <Modal title={t('在线客服', 'Live chat')} close={() => open('')}>
          <iframe
            data-ui="modern" className="min-h-[min(65vh,560px)] w-full border-0"
            title="Crisp"
            sandbox="allow-scripts allow-forms allow-same-origin"
            referrerPolicy="no-referrer"
            src={'https://go.crisp.chat/chat/embed/?website_id=' + site.crispWebsiteId}
          />
          <Button variant="outline" onClick={() => save({ ...consent, chat: false })}>
            {t('关闭并撤销客服授权', 'Close and revoke chat access')}
          </Button>
        </Modal>
      )}
    </footer>
  )
}
