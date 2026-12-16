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
import { Busy, Context, request, useRemote, useUi, type ArticleData, type Order, type Result, type State } from './common'
import { Footer } from './Integrations'
// @module ai
import { Chat } from './Chat'
import { Creator, Studio } from './Creator'
// @end
import { Account, Auth } from './Account'
import { Billing, Checkout, Pricing } from './Billing' // @only billing
import { Admin, Content } from './Content'
import './base.css'
import './editor.css' // @only ai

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
    ['/', t('创作台', 'Create')], // @only ai
    ['/chat', t('对话', 'Chat')], // @only ai
    ['/showcase', t('发现', 'Explore')], // @only showcase
    ['/pricing', t('定价', 'Pricing')], // @only billing
    ['/blog', t('博客', 'Blog')], // @only content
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
            {/* @module billing */}
            {enabled('billing') && (
              <Link className="balance" to="/billing">
                <Coins />
                {data.balance}
              </Link>
            )}
            {/* @end */}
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
                  {/* @module ai */}
                  {enabled('ai') && <Link to="/studio">{t('作品库', 'Library')}</Link>}
                  {/* @end */}
                  {/* @module billing */}
                  {enabled('billing') && <Link to="/billing">{t('账单与积分', 'Billing')}</Link>}
                  {/* @end */}
                  <Link to="/settings">{t('账户设置', 'Account settings')}</Link>
                  <Link to="/inbox">{t('通知', 'Inbox')}</Link>
                  {/* @module support */}
                  {enabled('support') && <Link to="/support">{t('支持工单', 'Support')}</Link>}
                  {/* @end */}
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
const profile = [
  '/settings', '/inbox',
  '/keys', // @only agents
  '/rewards', // @only affiliate
  '/support', // @only support
]
const restricted = [
  ...profile, '/admin',
  '/studio', // @only ai
  '/billing', // @only billing
]
function Pages() {
  const { state, path } = useUi()
  if (!visible(path)) return <Content missing />
  if (path === '/') return <Creator /> // @only ai
  if (auth.includes(path) || (!state.user && restricted.includes(path))) return <Auth />
  // @module ai
  if (path === '/chat') return <Chat />
  if (path === '/studio') return <Studio />
  // @end
  // @module billing
  if (path === '/billing') return <Billing />
  if (path === '/pricing') return <Pricing />
  // @end
  if (profile.includes(path)) return <Account />
  if (path === '/admin' && ((state.admin && state.data.admin) || state.permissions?.length)) return <Admin />
  return <Content />
}
export function App() {
  const path = useLocation({ select: (l) => (l.pathname === '/' ? product.home : l.pathname) })
  const navigate = useNavigate()
  const [state, set] = useState<State>(),
    [busy, lock] = useState(false),
    [error, fail] = useState('')
  const [en, language] = useState(localStorage.getItem('locale') === 'en')
  const article = useRemote<ArticleData>(
    visible(path) && path.startsWith('/blog/') ? 'posts/' + path.slice(6) : // @only content
    '',
  )
  useMetadata(state, path, en, article.value)
  const [theme, color] = useState(document.documentElement.dataset.theme || 'light')
  const [toast, notify] = useState(new URLSearchParams(location.search).get('error') || '')
  const [checkout, setCheckout] = useState<{ id: string; order?: Order }>(),
    [previewUrl, setPreviewUrl] = useState('')
  const t = (zh: string, eng: string) => (en ? eng : zh)
  const pay = (id: string, order?: Order) => setCheckout(id ? { id, order } : undefined)
  const go = (to: string) => void navigate({ to })
  const login = (redirect = path) => {
    sessionStorage.setItem('return', redirect)
    go('/register')
  }
  const refresh = async () => {
    try {
      const params = new URLSearchParams({ offset: String(new Date().getTimezoneOffset()) })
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
      let notifySuccess = !then && !result.pending
      // @module ai
      if (name === 'ai.finish' || name === 'ai/run') {
        notifySuccess = false
        if (result.status === 'failed')
          notify(t(result.error || '任务已失败，预占积分已释放',
            result.error === '等待生成超时' ? 'Task timed out. Reserved credits released.' : 'Task failed. Reserved credits released.'))
        else if (!then && result.status === 'succeeded') notify(t('已保存到作品库', 'Saved to library'))
      }
      // @end
      if (notifySuccess) notify(t('操作成功', 'Done'))
      then?.(result)
    } catch (err) {
      if (
        name === 'ai/run' || // @only ai
        (err as { status: number }).status === 401
      ) await refresh()
      notify((err as Error).message)
    } finally {
      running.current = false
      lock(false)
    }
  }
  useEffect(() => {
    void refresh()
  }, [])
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
      value={{ state, article, path, en, t, go, toast, run, busy, refresh, pay, notify, login, previewUrl, setPreviewUrl }}
    >
      <Header
        language={() => language(!en)}
        theme={theme}
        toggle={() => color(theme === 'dark' ? 'light' : 'dark')}
      />
      <Pages />
      <Footer />
      {/* @module billing */}
      {checkout && state.user && <Checkout key={checkout.id} id={checkout.id} initial={checkout.order} />}
      {/* @end */}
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
