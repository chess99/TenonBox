import { Help, Info } from './Help'
import { Journal, Article, UseCases } from './Journal'
import { ApiExplorer } from './ApiExplorer'
import './content.css'
import { useState } from 'react'
import { Link } from '@tanstack/react-router'
import { ArrowUpRight, Plus } from 'lucide-react'
import { Busy, Empty, Retry, useHistoryPage, Layout, Modal, Send, Status, money, useUi, values } from './common'
import { product } from '../product'
export { Admin } from './Admin'

function Showcase() {
  const {
    state: { user, data, sandbox, providers },
    t,
    run,
    pay,
    login,
  } = useUi()
  const [open, set] = useState(false)
  const submissions = useHistoryPage('submissions', t('我的提交', 'My submissions'))
  const domestic = (key: string) => key === 'alipay' || key === 'wechat'
  const cny = !sandbox && providers.payments.some(domestic) && providers.cnyPrices?.submission
  const usd = sandbox || providers.payments.some((p) => !domestic(p))
  const price = [usd && money(data.submissionPrice), cny && money(cny, 'CNY')].filter(Boolean).join(' / ')
  return (
    <Layout
      title={t('发现', 'Explore')}
      action={
        <button className="dark" onClick={() => (user ? set(true) : login())}>
          <Plus />
          {t('提交项目', 'Submit a project')}
        </button>
      }
    >
      <div className="columns">
        {data.showcase.map((s) => (
          <article key={s.id} className="stack card">
            <a target="_blank" rel="noopener noreferrer nofollow" href={s.url}>
              <h2>
                {s.title} <ArrowUpRight />
              </h2>
            </a>
            <p>{s.body}</p>
          </article>
        ))}
      </div>
      {!data.showcase.length && (
        <Empty>{t('还没有公开项目，欢迎提交第一份作品。', 'Be the first to share a project.')}</Empty>
      )}
      {data.submissions.length > 0 && (
        <>
          <h2>{t('我的提交', 'My submissions')}</h2>
          {submissions.items.map((s) => (
            <div className="card row" key={s.id}>
              <b>{s.title}</b>
              <Status value={s.status} />
              {s.status === 'unpaid' && <button onClick={() => pay(s.orderId)}>{t('继续支付', 'Pay')}</button>}
            </div>
          ))}
          {submissions.pager}
        </>
      )}
      {open && (
        <Modal title={t('提交项目', 'Submit project')} close={() => set(false)}>
          <form
            className="stack"
            onSubmit={(e) =>
              run('submission.create', values(e), (r) => {
                set(false)
                submissions.first()
                pay(r.orderId!)
              })
            }
          >
            <label>
              {t('项目名称', 'Project name')}
              <input name="title" required maxLength={150} />
            </label>
            <label>
              {t('网址', 'URL')}
              <input name="url" type="url" required placeholder="https://" />
            </label>
            <label>
              {t('简介', 'Description')}
              <textarea name="body" required maxLength={4000} />
            </label>
            <p>
              {t(
                '付款后进入审核，审核通过后公开展示。',
                'Projects are reviewed after payment and listed upon approval.',
              )}
            </p>
            <Send disabled={!price}>
              {price
                ? t('提交并支付', 'Submit and pay') + ' ' + price
                : t('在线支付暂未开放', 'Payments unavailable')}
            </Send>
          </form>
        </Modal>
      )}
    </Layout>
  )
}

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
    if (path === '/showcase') return <Showcase />
    if (path === '/cases') return <UseCases />
    if (path === '/docs' && product.preset === 'minimal') return <Access />
    if (path === '/api-explorer' || (path === '/docs' && product.preset === 'api')) return <ApiExplorer />
    if (path === '/docs' || path === '/help') return <Help key={String(en)} />
    if (['/privacy', '/terms', '/changelog'].includes(path)) return <Info />
    if (path === '/blog') return <Journal />
    if (path.startsWith('/blog/')) {
      if (article.value) return <Article post={article.value} />
      if (!article.error) return <Empty><Busy /></Empty>
      if (article.error.status !== 404) return <Retry {...article} />
    }
  }
  return (
    <Layout title={t('找不到页面', 'Page not found')}>
      <Link to="/">{t('返回首页', 'Home')}</Link>
    </Layout>
  )
}
