import { useEffect, useRef, useState } from 'react'
import {
  Link,
  RouterProvider,
  createRootRoute,
  createRoute,
  createRouter,
  useLocation,
  useNavigate,
} from '@tanstack/react-router'
import { Bell, ChevronDown, Coins, Globe2, LogOut, Menu, Moon, Sun, X } from 'lucide-react'
import { enabled, product } from '../product'
import { useMetadata, visible } from './routes'
import { Busy, Context, useUi, type Result, type State } from './common'
import { Footer } from './Integrations'
import { Chat } from './Chat'
import { Creator, Studio } from './Creator'
import { Account, Auth } from './Account'
import { Billing, Checkout, Pricing } from './Billing'
import { Admin, Content } from './Content'
import './base.css'
import './editor.css'

function Header({ language, theme, toggle }: { language: () => void; theme: string; toggle: () => void }) {
  const {
    state: { user, data, permissions },
    t,
    en,
    path,
    run,
    go,
  } = useUi()
  const [menu, show] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => show(false), [path])
  useEffect(() => {
    const hide = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) show(false)
    }
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') show(false)
    }
    document.addEventListener('click', hide)
    document.addEventListener('keydown', esc)
    return () => {
      document.removeEventListener('click', hide)
      document.removeEventListener('keydown', esc)
    }
  }, [])
  const links = [
    ['/', t('创作台', 'Create')],
    ['/chat', t('对话', 'Chat')],
    ['/showcase', t('发现', 'Explore')],
    ['/pricing', t('定价', 'Pricing')],
    ['/blog', t('博客', 'Blog')],
    [
      '/docs',
      product.preset === 'minimal'
        ? t('账户中心', 'Account')
        : product.preset === 'api'
          ? 'API'
          : t('文档', 'Docs'),
    ],
  ]
    .filter(([href]) => visible(href))
    .map(([href, title]) => (
      <Link key={href} to={href} className={path === href ? 'selected' : ''}>
        {title}
      </Link>
    ))
  return (
    <header>
      <Link className="brand" to="/">
        <img src="/tenon.svg" alt="" />
        {product.brand}
        {!en && product.brandZh && <span>{product.brandZh}</span>}
      </Link>
      <nav>{links}</nav>
      <div className="tools">
        <button className="plain language" onClick={language} title={t('English', '简体中文')}>
          <Globe2 />
          {t('EN', '中文')}
        </button>
        <button className="icon" onClick={toggle} title={t('切换主题', 'Toggle theme')}>
          {theme === 'dark' ? <Sun /> : <Moon />}
        </button>
        <i />
        {user ? (
          <>
            {enabled('billing') && (
              <Link className="balance" to="/billing">
                <Coins />
                {data.balance}
              </Link>
            )}
            <Link to="/inbox" className="inbox" title={t('通知', 'Inbox')}>
              <Bell />
              {data.notifications.some((n) => !n.read) && <b />}
            </Link>
          </>
        ) : (
          <>
            <Link to="/login" className="sign-in">
              {t('登录', 'Log in')}
            </Link>
            <Link to="/register" className="button dark sign-up">
              {t('免费注册', 'Sign up')}
            </Link>
          </>
        )}
        <div ref={ref} className={user ? 'account' : 'guest'}>
          <button
            className="plain"
            title={user?.name || t('菜单', 'Menu')}
            aria-expanded={menu}
            onClick={() => show(!menu)}
          >
            {user ? (
              <>
                <b className="avatar">{Array.from(user.name)[0].toUpperCase()}</b>
                <ChevronDown />
              </>
            ) : (
              <Menu />
            )}
          </button>
          {menu && (
            <div className="menu" onClick={() => show(false)}>
              {user && (
                <>
                  <strong>{user.name}</strong>
                  <small>{user.email}</small>
                  <hr />
                </>
              )}
              <div className="mobile-links">{links}</div>
              {user ? (
                <>
                  {enabled('ai') && <Link to="/studio">{t('作品库', 'Library')}</Link>}
                  {enabled('billing') && <Link to="/billing">{t('账单与积分', 'Billing')}</Link>}
                  <Link to="/settings">{t('账户设置', 'Account settings')}</Link>
                  <Link to="/inbox">{t('通知', 'Inbox')}</Link>
                  {enabled('support') && <Link to="/support">{t('支持工单', 'Support')}</Link>}
                  {(user.role === 'admin' || !!permissions?.length) && <Link to="/admin">{t('管理后台', 'Admin')}</Link>}
                  <hr />
                  <button
                    onClick={() =>
                      run('auth/logout', {}, () => {
                        for (const item of [
                          'draft',
                          'prompt-text',
                          'prompt-video',
                          'prompt-music',
                          'prompt-image',
                          'return',
                          'chat-id',
                          'chat-draft',
                        ])
                          sessionStorage.removeItem(item)
                        go('/')
                      })
                    }
                  >
                    <LogOut />
                    {t('退出登录', 'Log out')}
                  </button>
                </>
              ) : (
                <Link to="/register">{t('免费注册', 'Sign up')}</Link>
              )}
            </div>
          )}
        </div>
      </div>
    </header>
  )
}
const auth = ['/register', '/login', '/forgot', '/reset', '/verify']
const profile = ['/settings', '/inbox', '/keys', '/rewards', '/support']
const restricted = [...profile, '/studio', '/billing', '/admin']
function Pages() {
  const { state, path } = useUi()
  if (!visible(path)) return <Content missing />
  if (path === '/') return <Creator />
  if (auth.includes(path) || (!state.user && restricted.includes(path))) return <Auth />
  if (path === '/chat') return <Chat />
  if (path === '/studio') return <Studio />
  if (path === '/billing') return <Billing />
  if (path === '/pricing') return <Pricing />
  if (profile.includes(path)) return <Account />
  if (path === '/admin' && ((state.admin && state.data.admin) || state.permissions?.length)) return <Admin />
  return <Content />
}
async function request(path: string, data?: object) {
  const headers = { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() }
  const res = await fetch(
    '/api/' + path,
    data ? { method: 'POST', headers, body: JSON.stringify(data) } : { cache: 'no-store' },
  )
  const json = await res.json()
  if (!res.ok) throw Object.assign(new Error(json.error || res.statusText), { status: res.status })
  return json
}
export function App() {
  const path = useLocation({ select: (l) => (l.pathname === '/' ? product.home : l.pathname) })
  const navigate = useNavigate()
  const [state, set] = useState<State>(),
    [busy, lock] = useState(false),
    [error, fail] = useState('')
  const [en, language] = useState(localStorage.getItem('locale') === 'en')
  useMetadata(state, path, en)
  const [theme, color] = useState(document.documentElement.dataset.theme || 'light')
  const [toast, notify] = useState(new URLSearchParams(location.search).get('error') || '')
  const [order, pay] = useState(''),
    [previewUrl, setPreviewUrl] = useState('')
  const t = (zh: string, eng: string) => (en ? eng : zh)
  const go = (to: string) => void navigate({ to })
  const login = (redirect = path) => {
    sessionStorage.setItem('return', redirect)
    go('/register')
  }
  const refresh = async () => {
    try {
      const params = new URLSearchParams({ offset: String(new Date().getTimezoneOffset()) })
      if (path.startsWith('/blog/')) params.set('slug', decodeURIComponent(path.slice(6)))
      set(await request('state?' + params))
      fail('')
    } catch (err) {
      fail((err as Error).message)
    }
  }
  const running = useRef(false)
  async function run(name: string, params: object = {}, then?: (result: Result) => void) {
    if (running.current) return
    running.current = true
    lock(true)
    notify('')
    try {
      const result = await request(name.includes('/') ? name : 'actions/' + name, params)
      await refresh()
      if (name === 'ai.finish' && 'success' in params && !params.success)
        notify(t('任务已失败，预占积分已释放', 'Task failed. Reserved credits released.'))
      else if (!then && !result.pending && (name === 'ai.finish' || name === 'ai/run'))
        notify(t('已保存到作品库', 'Saved to library'))
      else if (!then && !result.pending) notify(t('操作成功', 'Done'))
      then?.(result)
    } catch (err) {
      if (name === 'ai/run' || (err as { status: number }).status === 401) await refresh()
      notify((err as Error).message)
    } finally {
      running.current = false
      lock(false)
    }
  }
  useEffect(() => {
    void refresh()
  }, [path.startsWith('/blog/') ? path : ''])
  // 浏览器原生校验的默认语言取自系统，随界面语言切换提示。
  useEffect(() => {
    function validate(event: Event) {
      const field = event.target
      if (!(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement)) return
      field.setCustomValidity('')
      const v = field.validity
      const message = v.valueMissing
        ? t('请填写此项', 'Please fill in this field')
        : v.typeMismatch
          ? field.type === 'email'
            ? t('请输入有效的邮箱地址', 'Enter a valid email address')
            : t('请输入完整网址', 'Enter a valid URL')
          : v.tooShort
            ? t('请至少输入 ' + field.minLength + ' 个字符', 'Use at least ' + field.minLength + ' characters')
            : v.rangeUnderflow && field instanceof HTMLInputElement
              ? t('最小值为 ' + field.min, 'Minimum is ' + field.min)
              : v.rangeOverflow && field instanceof HTMLInputElement
                ? t('最大值为 ' + field.max, 'Maximum is ' + field.max)
                : field.required && field.type !== 'password' && !field.value.trim()
                  ? t('内容不能为空', 'Enter a value')
                  : ''
      field.setCustomValidity(message)
    }
    document.addEventListener('input', validate, true)
    document.addEventListener('invalid', validate, true)
    return () => {
      document.removeEventListener('input', validate, true)
      document.removeEventListener('invalid', validate, true)
    }
  }, [en])
  useEffect(() => {
    document.documentElement.lang = en ? 'en' : 'zh-CN'
    localStorage.setItem('locale', en ? 'en' : 'zh-CN')
  }, [en])
  useEffect(() => {
    document.documentElement.dataset.theme = theme
    localStorage.setItem('theme', theme)
  }, [theme])
  useEffect(() => {
    if (toast) {
      const id = setTimeout(() => notify(''), 4400)
      return () => clearTimeout(id)
    }
  }, [toast])
  useEffect(() => {
    window.scrollTo(0, 0)
  }, [path])
  if (!state || error)
    return (
      <div className="empty">
        {error ? (
          <>
            <p>{error}</p>
            <button onClick={refresh}>{t('重试', 'Retry')}</button>
          </>
        ) : (
          <Busy />
        )}
      </div>
    )
  return (
    <Context.Provider
      value={{ state, path, en, t, go, toast, run, busy, refresh, pay, notify, login, previewUrl, setPreviewUrl }}
    >
      <Header
        language={() => language(!en)}
        theme={theme}
        toggle={() => color(theme === 'dark' ? 'light' : 'dark')}
      />
      <Pages />
      <Footer />
      {order && <Checkout id={order} />}
      {toast && (
        <div role="status" className="toast">
          {toast}
          <button className="icon" title={t('关闭', 'Close')} onClick={() => notify('')}>
            <X />
          </button>
        </div>
      )}
    </Context.Provider>
  )
}
function browserRouter() {
  const root = createRootRoute({ component: App })
  return createRouter({
    routeTree: root.addChildren([
      createRoute({ getParentRoute: () => root, path: '$' }),
      createRoute({ getParentRoute: () => root, path: '/' }),
    ]),
  })
}

export function TenonApp() {
  const [router] = useState(browserRouter)
  return <RouterProvider router={router} />
}
