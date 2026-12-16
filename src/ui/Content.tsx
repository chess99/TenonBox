import { Help, Info } from './Help'
import { Journal, Article, UseCases } from './Journal' // @only content
import { ApiExplorer } from './ApiExplorer' // @only agents
import './content.css'
import { Showcase } from './Showcase' // @only showcase
import { Link } from '@tanstack/react-router'
import { enabled } from '../product'
import { Busy, Empty, Retry, Layout, useUi } from './common'
import { product } from '../product'
export { Admin } from './Admin'

function Access() {
  const {
    state: { user },
    t,
  } = useUi()
  return (
    <Layout title={t('账户中心', 'Account center')}>
      <section className="stack card">
        <img width="52" src="/tenon.svg" alt="" />
        {user ? (
          <>
            <h2>{user.name}</h2>
            <p>
              {user.email} · {user.verified ? t('已验证', 'Verified') : t('待验证', 'Not verified')}
            </p>
            <div className="group">
              <Link className="button dark" to="/settings">
                {t('账户设置', 'Account settings')}
              </Link>
              <Link className="button" to="/inbox">
                {t('通知', 'Inbox')}
              </Link>
            </div>
          </>
        ) : (
          <>
            <h2>{product.brand}</h2>
            <div className="group">
              <Link className="button dark" to="/login">
                {t('登录', 'Log in')}
              </Link>
              <Link className="button" to="/register">
                {t('创建账户', 'Create account')}
              </Link>
              <Link className="accent" to="/forgot">
                {t('找回密码', 'Reset password')}
              </Link>
            </div>
          </>
        )}
      </section>
    </Layout>
  )
}

export function Content({ missing = false }: { missing?: boolean }) {
  const { article, path, t, en } = useUi()
  if (!missing) {
    if (path === '/showcase') return <Showcase /> // @only showcase
    if (path === '/cases') return <UseCases /> // @only content
    if (path === '/docs' && product.preset === 'minimal') return <Access />
    if (enabled('agents') && (path === '/api-explorer' || (path === '/docs' && product.preset === 'api'))) return <ApiExplorer /> // @only agents
    if (path === '/docs' || path === '/help') return <Help key={String(en)} />
    if (['/privacy', '/terms', '/changelog'].includes(path)) return <Info />
    // @module content
    if (path === '/blog') return <Journal />
    if (path.startsWith('/blog/')) {
      if (article.value) return <Article post={article.value} />
      if (!article.error) return <Empty><Busy /></Empty>
      if (article.error.status !== 404) return <Retry {...article} />
    }
    // @end
  }
  return (
    <Layout title={t('找不到页面', 'Page not found')}>
      <Link to="/">{t('返回首页', 'Home')}</Link>
    </Layout>
  )
}
