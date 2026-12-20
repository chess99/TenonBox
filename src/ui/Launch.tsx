import { Link } from '@tanstack/react-router'
import { ArrowUpRight } from 'lucide-react'
import { enabled, landingCopy, product } from '../product'
import { useUi } from './common'
import './launch.css'

// 两种首页都只指向真实安装的功能。即使后续移除模块，也保留可达的账户入口。
export function Launch() {
  const { t, login, state: { user } } = useUi()
  const directory = product.preset === 'directory' && enabled('showcase')
  const billing = enabled('billing')
  const copy = landingCopy()
  const destination = directory ? '/showcase' : billing ? '/pricing' : '/settings'
  const primary = directory ? t('提交我的项目', 'Submit my project') : user ? t('进入我的账户', 'Open my account') : t('创建免费账户', 'Create a free account')
  const journey = directory ? [
    t('准备项目', 'Prepare a listing'), t('写下项目能做什么，附上访问网址，并挑选封面。', 'Describe what your project does, add its website and choose a cover.'),
    t('付款送审', 'Submit for review'), t('提交前可查看费用。付款后由编辑审核，需要修改时会收到具体意见。', 'Check the listing fee before paying. An editor reviews your submission and sends feedback if needed.'),
    t('公开收录', 'Go public'), t('通过后，读者可以从目录访问你的项目。需要更新时，可先下架再送审。', 'Once approved, readers can visit your project from the directory. Take it down and resubmit to make changes.'),
  ] : [
    t('建立账户', 'Create an account'), t('使用邮箱注册，以后在同一处管理账户和通知。', 'Register with an email address to keep your settings and notifications together.'),
    billing ? t('比较方案', 'Compare plans') : t('完善资料', 'Set up your profile'), billing ? t('对照价格、积分和有效期，再决定是否购买。', 'Compare prices, credits and terms before choosing whether to buy.') : t('查看账户设置，按需更新资料。', 'Review your account settings and update your details.'),
    billing ? t('核对账单', 'Review your billing') : t('查看通知', 'Check your inbox'), billing ? t('在账单页查找订单和积分记录。', 'Find orders and credit history in your billing area.') : t('随时回到账户查看最新通知。', 'Revisit your inbox for account updates.'),
  ]
  const blocks = product.blocks ?? ['story', 'workflow', 'faq']
  return <main className={'launch' + (directory ? ' launch-directory' : '')}>
    <section className="launch-hero">
      <div>
        <p className="launch-kicker">{product.brand} / {directory ? t('项目目录', 'PROJECT DIRECTORY') : t('会员服务', 'MEMBER SERVICES')}</p>
        <h1>{t(...copy.title)}</h1>
        <p className="launch-intro">{t(...copy.summary)}</p>
        <div className="group">
          {user ? <Link className="button dark" to={directory ? '/showcase' : '/settings'}>{primary}</Link> :
            <button className="dark" onClick={() => login(destination)}>{primary}</button>}
          {(directory || billing) && <Link className="button" to={destination}>{directory ? t('浏览目录', 'Browse the directory') : t('查看定价', 'See pricing')} <ArrowUpRight /></Link>}
        </div>
      </div>
      <div className="launch-print" aria-hidden="true"><i /><i /><i /><b>{directory ? 'INDEX' : 'EDITION'} / 01</b></div>
    </section>
    {blocks.map(key => key === 'story' ? <section className="launch-story" key={key}>
      <p className="launch-kicker">{directory ? t('收录原则', 'EDITORIAL POLICY') : t('开始之前', 'BEFORE YOU BEGIN')}</p>
      <h2>{directory ? t('付费送审，通过后收录。', 'A review fee, not a promise of placement.') : t('先逛逛，再决定。', 'Explore before you commit.')}</h2>
      <p>{directory ? t('编辑会核对简介和链接。退回修改后可沿用原订单再次送审。', 'An editor checks the description and link. If changes are requested, resubmit using the same order.') :
        t('注册不需要银行卡，不会自动创建付费订单。', 'Registration does not require a card or create a paid order.')}</p>
    </section> : key === 'workflow' ? <section className="launch-steps" key={key} aria-label={t('使用流程', 'How it works')}>
      {[0, 1, 2].map(i => <article key={i}><small>0{i + 1}</small><h2>{journey[i * 2]}</h2><p>{journey[i * 2 + 1]}</p></article>)}
    </section> : key === 'faq' ? <section className="launch-faq" key={key}>
      <h2>{t('常见问题', 'Common questions')}</h2>
      <details><summary>{directory ? t('项目下架会自动退款吗？', 'Does taking a listing down issue a refund?') : t('我需要马上付费吗？', 'Do I need to pay now?')}</summary>
        <p>{directory ? t('不会。下架只改变公开状态，退款需另行处理。', 'No. Taking a listing down changes its visibility only. Refunds are handled separately.') :
          t('不用。创建账户不会扣费。', 'No. Creating an account is free.')}</p></details>
      <Link to="/help">{t('前往帮助中心', 'Visit the help center')} ↗</Link>
    </section> : null)}
  </main>
}
