import { Help, Info } from './Help'
import { lazy } from 'react'
import './content.css'
import { Link } from '@tanstack/react-router'
import { enabled } from '../product'
import { Busy, Empty, Retry, Layout, useUi } from './common'
import { product } from '../product'

const Journal = lazy(() => import('./Journal').then(m => ({ default: m.Journal }))) // @only content
const Article = lazy(() => import('./Journal').then(m => ({ default: m.Article }))) // @only content
const UseCases = lazy(() => import('./Journal').then(m => ({ default: m.UseCases }))) // @only content
const ApiExplorer = lazy(() => import('./ApiExplorer').then(m => ({ default: m.ApiExplorer }))) // @only agents
const Showcase = lazy(() => import('./Showcase').then(m => ({ default: m.Showcase }))) // @only showcase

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

export function DocsPage() {
  const { en } = useUi()
  if (product.preset === 'minimal') return <Access />
  if (product.preset === 'api' && enabled('agents')) return <ApiExplorer /> // @only agents
  return <Help key={String(en)} />
}

export function Content({ missing = false }: { missing?: boolean }) {
  const { article, path, t, en } = useUi()
  if (!missing) {
    if (path === '/showcase') return <Showcase /> // @only showcase
    if (path === '/cases') return <UseCases /> // @only content
    if (path === '/docs') return <DocsPage />
    if (enabled('agents') && path === '/api-explorer') return <ApiExplorer /> // @only agents
    if (path === '/help') return <Help key={String(en)} />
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
