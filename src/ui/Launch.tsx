import { Link } from '@tanstack/react-router'
import { ArrowUpRight } from 'lucide-react'
import { enabled, landingCopy, product } from '../product'
import { useUi } from './common'
import { Button, buttonVariants } from '../components/ui/button'
import { LaunchPrint } from '../components/blocks/launch-print'
const kicker = 'font-mono text-xs font-semibold tracking-widest text-accent-foreground'
const section = 'mt-10 border-t border-border pt-6'
const heading = 'my-2 text-xl font-bold tracking-tight'
const body = 'max-w-[75ch] leading-relaxed text-muted-foreground'

// 两种首页都只指向真实安装的功能。即使后续移除模块，也保留可达的账户入口。
export function Launch() {
  const { t, login, state: { user, site } } = useUi()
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
  return <main data-ui="modern" className="mx-auto max-w-[1120px] px-[22px] pt-[clamp(20px,5vw,72px)] pb-[70px]">
    <section data-block="hero" className="grid items-center gap-[clamp(24px,6vw,80px)] min-[691px]:grid-cols-[1.4fr_1fr]">
      <div>
        <p data-slot="kicker" className={kicker}>{site.brand} / {directory ? t('项目目录', 'PROJECT DIRECTORY') : t('会员服务', 'MEMBER SERVICES')}</p>
        <h1 className="my-[.34em] max-w-[15ch] text-[clamp(36px,5.2vw,76px)] leading-[1.08] font-bold tracking-[-.05em] text-balance">{t(...copy.title)}</h1>
        <p className="mt-4 mb-6 max-w-[52ch] text-lg leading-relaxed text-muted-foreground">{t(...copy.summary)}</p>
        <div className="flex flex-wrap items-center gap-2.5">
          {user ? <Link className={buttonVariants({variant:'secondary'})} to={directory ? '/showcase' : '/settings'}>{primary}</Link> :
            <Button variant="secondary" onClick={() => login(destination)}>{primary}</Button>}
          {(directory || billing) && <Link className={buttonVariants({variant:'outline'})} to={destination}>{directory ? t('浏览目录', 'Browse the directory') : t('查看定价', 'See pricing')} <ArrowUpRight /></Link>}
        </div>
      </div>
      <LaunchPrint directory={directory}/>
    </section>
    {blocks.map(key => key === 'story' ? <section data-block="story" className={section} key={key}>
      <p data-slot="kicker" className={kicker}>{directory ? t('收录原则', 'EDITORIAL POLICY') : t('开始之前', 'BEFORE YOU BEGIN')}</p>
      <h2 className={heading}>{directory ? t('付费送审，通过后收录。', 'A review fee, not a promise of placement.') : t('先逛逛，再决定。', 'Explore before you commit.')}</h2>
      <p className={body}>{directory ? t('编辑会核对简介和链接。退回修改后可沿用原订单再次送审。', 'An editor checks the description and link. If changes are requested, resubmit using the same order.') :
        t('注册不需要银行卡，不会自动创建付费订单。', 'Registration does not require a card or create a paid order.')}</p>
    </section> : key === 'workflow' ? <section data-block="workflow" className={section + ' grid gap-6 min-[691px]:grid-cols-3'} key={key} aria-label={t('使用流程', 'How it works')}>
      {[0, 1, 2].map(i => <article key={i}><small className={kicker}>0{i + 1}</small><h2 className={heading}>{journey[i * 2]}</h2><p className={body}>{journey[i * 2 + 1]}</p></article>)}
    </section> : key === 'faq' ? <section data-block="faq" className={section} key={key}>
      <h2 className={heading}>{t('常见问题', 'Common questions')}</h2>
      <details className="py-3"><summary className="cursor-pointer font-semibold">{directory ? t('项目下架会自动退款吗？', 'Does taking a listing down issue a refund?') : t('我需要马上付费吗？', 'Do I need to pay now?')}</summary>
        <p className={body}>{directory ? t('不会。下架只改变公开状态，退款需另行处理。', 'No. Taking a listing down changes its visibility only. Refunds are handled separately.') :
          t('不用。创建账户不会扣费。', 'No. Creating an account is free.')}</p></details>
      <Link className="font-semibold text-accent-foreground hover:underline" to="/help">{t('前往帮助中心', 'Visit the help center')} ↗</Link>
    </section> : null)}
  </main>
}
