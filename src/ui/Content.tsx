import { lazy } from 'react'
import './content.css'
import { Link } from '@tanstack/react-router'
import { enabled } from '../product'
import { Busy, Empty, Retry, useUi } from './common'
import { DocumentPage, documentPanel } from '../components/blocks/document-page'
import { buttonVariants } from '../components/ui/button'
import { product } from '../product'

const Help = lazy(() => import('./Help').then(m => ({ default: m.Help })))
const Info = lazy(() => import('./Help').then(m => ({ default: m.Info })))
const Journal = lazy(() => import('./Journal').then(m => ({ default: m.Journal }))) // @only content
const Article = lazy(() => import('./Journal').then(m => ({ default: m.Article }))) // @only content
const UseCases = lazy(() => import('./Journal').then(m => ({ default: m.UseCases }))) // @only content
const ApiExplorer = lazy(() => import('./ApiExplorer').then(m => ({ default: m.ApiExplorer }))) // @only agents
const Showcase = lazy(() => import('./Showcase').then(m => ({ default: m.Showcase }))) // @only showcase

function Access() {
  const {
    state: { user, site },
    t,
  } = useUi()
  return (
    <DocumentPage title={t('账户中心', 'Account center')}>
      <section className={documentPanel}>
        <img width="52" src="/tenon.svg" alt="" />
        {user ? (
          <>
            <h2 className="text-xl font-bold">{user.name}</h2>
            <p className="text-muted-foreground">
              {user.email} · {user.verified ? t('已验证', 'Verified') : t('待验证', 'Not verified')}
            </p>
            <div className="flex flex-wrap gap-2">
              <Link className={buttonVariants({variant:'secondary'})} to="/settings">
                {t('账户设置', 'Account settings')}
              </Link>
              <Link className={buttonVariants({variant:'outline'})} to="/inbox">
                {t('通知', 'Inbox')}
              </Link>
            </div>
          </>
        ) : (
          <>
            <h2 className="text-xl font-bold">{site.brand}</h2>
            <div className="flex flex-wrap gap-2">
              <Link className={buttonVariants({variant:'secondary'})} to="/login">
                {t('登录', 'Log in')}
              </Link>
              <Link className={buttonVariants({variant:'outline'})} to="/register">
                {t('创建账户', 'Create account')}
              </Link>
              <Link className="self-center text-accent-foreground hover:underline" to="/forgot">
                {t('找回密码', 'Reset password')}
              </Link>
            </div>
          </>
        )}
      </section>
    </DocumentPage>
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
    <DocumentPage title={t('找不到页面', 'Page not found')}>
      <Link to="/">{t('返回首页', 'Home')}</Link>
    </DocumentPage>
  )
}
