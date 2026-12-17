import { enabled as feature } from '../product'
import { Check, Coins } from 'lucide-react'
import { Empty, Layout, money, useUi, type Plan } from './common'

export function expected(plan: Plan) {
  return { expectedPrice: plan.price, expectedCredits: plan.credits, expectedCnyPrice: plan.cnyPrice ?? 0 }
}

export const domestic = (key: string) => key === 'wechat' || key === 'alipay'
export function price(usd: number, cny?: number, showUsd = true) {
  if (!cny) return money(usd)
  return (showUsd ? money(usd) + ' / ' : '') + money(cny, 'CNY')
}

export function Pricing() {
  const {
    state: { data, user, providers, sandbox },
    t,
    run,
    pay,
    login,
    busy,
  } = useUi()
  const usd = sandbox || providers.payments.some((key) => !domestic(key))
  const cny =
    !sandbox && providers.payments.some(domestic)
      ? Object.fromEntries(data.plans.filter((p) => p.cnyPrice).map((p) => [p.id, p.cnyPrice]))
      : {}
  const enabled = usd || Object.keys(cny).length > 0
  return (
    <Layout title={t('定价', 'Pricing')}>
      <p>
        {data.signupCredits > 0 &&
          t(
            `新账户赠送 ${data.signupCredits} 积分，有效期 ${data.signupDays} 天。`,
            `New accounts get ${data.signupCredits} credits for ${data.signupDays} days. `,
          )}
        {feature('ai') &&
          t(`每张海报消耗 ${data.costs.image} 积分。`, `Each poster costs ${data.costs.image} credits.`)}
      </p>
      {!data.plans.length && <Empty>{t('暂无在售套餐', 'No plans are currently available')}</Empty>}
      {sandbox && (
        <small>{t('沙盒环境仅模拟支付，不会实际扣款。', 'Payments are simulated in this sandbox.')}</small>
      )}
      {!enabled && <small>{t('在线支付暂未开放。', 'Payments are currently unavailable.')}</small>}
      <div className="columns pricing">
        {data.plans.map((p) => (
          <section key={p.id} className={'stack card ' + (p.interval === 'month' ? 'featured' : '')}>
            <h2>{p.name}</h2>
            <div>
              <strong>{price(p.price, cny[p.id], usd)}</strong>{' '}
              {p.interval === 'once'
                ? t('一次性', 'once')
                : p.interval === 'month'
                  ? t('/ 月', '/ month')
                  : t('/ 年', '/ year')}
            </div>
            <span>
              <Coins /> {p.credits} {t('积分', 'credits')}
            </span>
            <span>
              <Check />{' '}
              {feature('ai')
                ? t(
                    '可生成 ' + Math.floor(p.credits / data.costs.image) + ' 张海报',
                    'Up to ' + Math.floor(p.credits / data.costs.image) + ' posters',
                  )
                : p.interval === 'once'
                  ? t('长期有效', 'No expiration')
                  : providers.stripeAuto
                    ? t('Stripe 自动续订', 'Stripe auto-renewal')
                    : t('到期手动续订', 'Renew manually')}
            </span>
            <button
              disabled={busy || (!usd && !cny[p.id])}
              className={p.interval === 'month' ? 'primary' : 'dark'}
              onClick={() =>
                user ? run('billing.checkout', { planId: p.id, ...expected(p) }, (r) => pay(r.orderId!, r.order)) : login()
              }
            >
              {p.interval === 'once'
                ? t('购买积分', 'Buy credits')
                : p.interval === 'month'
                  ? t('按月订阅', 'Subscribe monthly')
                  : t('按年订阅', 'Subscribe yearly')}
            </button>
          </section>
        ))}
      </div>
      <small>
        {feature('ai') &&
          t('积分可用于海报、文案、音乐与视频创作。', 'Credits cover posters, writing, music and video.')}
      </small>
    </Layout>
  )
}
