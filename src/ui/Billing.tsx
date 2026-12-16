import { useEffect, useState } from 'react'
import { enabled as feature } from '../product'
import { Link } from '@tanstack/react-router'
import { Check, Coins } from 'lucide-react'
import { Empty, Layout, Modal, Send, Status, date, money, stamp, useUi, values } from './common'

const domestic = (key: string) => key === 'wechat' || key === 'alipay'
function price(usd: number, cny?: number, showUsd = true) {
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
  const cny = !sandbox && providers.payments.some(domestic) ? providers.cnyPrices ?? {} : {}
  const enabled = usd || Object.keys(cny).length > 0
  return (
    <Layout title={t('定价', 'Pricing')}>
      {feature('ai') ? (
        <p>
          {t(
            '新账户赠送 30 积分，有效期 30 天。每张海报消耗 4 积分。',
            'New accounts get 30 credits for 30 days. Each poster costs 4 credits.',
          )}
        </p>
      ) : (
        <p>{t('新账户赠送 30 积分，有效期 30 天。', 'New accounts get 30 credits for 30 days.')}</p>
      )}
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
                ? t('可生成 ' + p.credits / 4 + ' 张海报', 'Up to ' + p.credits / 4 + ' posters')
                : p.interval === 'once'
                  ? t('长期有效', 'No expiration')
                  : providers.stripeAuto
                    ? t('Stripe 自动续订', 'Stripe auto-renewal')
                    : t('到期手动续订', 'Renew manually')}
            </span>
            <button
              disabled={busy || (!usd && !cny[p.id])}
              className={p.interval === 'month' ? 'primary' : 'dark'}
              onClick={() => (user ? run('billing.checkout', { planId: p.id }, (r) => pay(r.orderId!)) : login())}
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
          t(
            '积分可用于海报、文案、音乐与视频创作。',
            'Credits cover posters, writing, music and video.',
          )}
      </small>
    </Layout>
  )
}
export function Checkout({ id }: { id: string }) {
  const {
    state: { data, sandbox, providers },
    pay,
    go,
    run,
    busy,
    t,
    notify,
    refresh,
  } = useUi()
  const [qr, setQR] = useState('')
  const order = data.orders.find((o) => o.id === id)
  useEffect(() => {
    if (!qr || !order) return
    if (order.status !== 'pending') {
      pay('')
      go(order.planId === 'submission' ? '/showcase' : '/billing')
      notify(order.status === 'paid' ? t('支付成功', 'Payment successful') : t('订单已退款', 'Order refunded'))
      return
    }
    const timer = setTimeout(() => void refresh(), 4000)
    return () => clearTimeout(timer)
  }, [qr, order, refresh])
  if (!order) return null
  const channels = providers.payments.filter((key) =>
    (!order.paymentProvider || order.paymentProvider === key) && (!domestic(key) || order.cnyPrice))
  const hasDomestic = !sandbox && channels.some(domestic)
  const mode = /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) ? 'h5' : 'pc'
  const repeat = order.planId.startsWith('studio-')
  const period = order.planId === 'studio-month' ? t('按月', 'monthly') : t('按年', 'yearly')
  return (
    <Modal title={t('确认订单', 'Checkout')} close={() => pay('')}>
      <div className="row">
        <b>{order.planId}</b>
        <h2>{hasDomestic
          ? price(order.amount, order.cnyPrice, channels.some((key) => !domestic(key)))
          : money(order.amount, order.currency)}</h2>
      </div>
      <small>{id}</small>
      {sandbox ? (
        <>
          <p>{t('沙盒支付，不会实际扣款。', 'Sandbox payment. No money will be charged.')}</p>
          <button
            className="primary"
            disabled={busy}
            onClick={() =>
              run('billing.pay', { orderId: id }, () => {
                pay('')
                go(order.planId === 'submission' ? '/showcase' : '/billing')
                notify(t('支付成功', 'Payment successful'))
              })
            }
          >
            {t('确认支付', 'Confirm payment')} {money(order.amount)}
          </button>
        </>
      ) : qr ? (
        <>
          <img src={qr} alt={t('微信支付二维码', 'WeChat Pay QR code')} width={245}
            style={{ alignSelf: 'center', maxWidth: '100%' }} />
          <p>{t('请用微信扫码支付，完成后此页会自动更新。', 'Scan with WeChat. This page updates after payment.')}</p>
          <button onClick={refresh}>{t('刷新支付状态', 'Check payment status')}</button>
        </>
      ) : channels.length ? (
        channels.map((key) => (
          <button
            className="primary"
            key={key}
            disabled={busy}
            onClick={() =>
              run('payments/' + key + '/session', {
                orderId: id, ...(domestic(key) && { expectedAmount: order.cnyPrice, mode }),
              }, (r) => {
                if (r.qr) setQR(r.qr)
                else if (r.url && key === 'wechat') {
                  const link = document.createElement('a')
                  link.referrerPolicy = 'origin'
                  link.href = r.url
                  link.click()
                } else if (r.url) location.assign(r.url)
              })
            }
          >
            {key === 'alipay' ? t('支付宝', 'Alipay') : key === 'wechat' ? t('微信支付', 'WeChat Pay') : key}
            {' · '}{domestic(key) ? money(order.cnyPrice!, 'CNY') : money(order.amount)}
            {repeat &&
              (key === 'stripe' && providers.stripeAuto && !order.manualRenewal
                ? t(' · ' + period + '自动续费', ' · Renews ' + period)
                : t(' · 仅本期', ' · One period'))}
          </button>
        ))
      ) : (
        <p>{t('在线支付暂未开放。', 'Payments are currently unavailable.')}</p>
      )}
      <button onClick={() => pay('')}>{t('稍后支付', 'Pay later')}</button>
    </Modal>
  )
}
export function Billing() {
  const {
    state: {
      data: { ledger, orders, subscription: s, balance, reserved },
      providers,
      sandbox,
    },
    run,
    t,
    pay,
    refresh,
  } = useUi()
  return (
    <Layout
      title={t('账单与积分', 'Billing')}
      action={
        <Link to="/pricing" className="button primary">
          {t('充值', 'Get credits')}
        </Link>
      }
    >
      <div className="columns">
        <div className="card stack">
          <small>{t('可用积分', 'Available credits')}</small>
          <h1>
            <Coins /> {balance}
          </h1>
          <small>
            {t('预占积分', 'Reserved credits')} {reserved}
          </small>
          <form className="group" onSubmit={(e) => run('credits.redeem', values(e))}>
            <input name="code" placeholder={t('兑换码', 'Redemption code')} required />
            <Send variant="dark">{t('兑换', 'Redeem')}</Send>
          </form>
        </div>
        <div className="card stack">
          <h2>{t('订阅', 'Subscription')}</h2>
          {s ? (
            <>
              <div className="row">
                {s.planId}
                <Status value={s.status} />
              </div>
              <span>
                {t('有效期至', 'Valid until')} {date(s.expiresAt)}
              </span>
              <div className="group">
                {(!s.automatic || (s.status === 'expired' && s.cancelRequested)) && (
                  <button
                    disabled={!sandbox && !providers.payments.length}
                    onClick={() => run('billing.renew', {}, (r) => pay(r.orderId!))}
                  >
                    {t('续订', 'Renew')}
                  </button>
                )}
                {s.automatic ? (
                  !s.cancelRequested ? (
                    <button
                      onClick={() =>
                        confirm(t('确认停止 Stripe 自动续费？', 'Stop Stripe auto-renewal?')) &&
                        run('payments/stripe/cancel')
                      }
                    >
                      {t('停止自动续费', 'Stop auto-renewal')}
                    </button>
                  ) : (
                    <small>{t('已申请停止续费', 'Cancellation requested')}</small>
                  )
                ) : (
                  s.status === 'active' && (
                    <button
                      onClick={() =>
                        confirm(
                          t(
                            '确认取消订阅？本期权益将保留至到期日。',
                            'Cancel subscription? Benefits remain until expiry.',
                          ),
                        ) && run('billing.cancel')
                      }
                    >
                      {t('取消订阅', 'Cancel subscription')}
                    </button>
                  )
                )}
              </div>
            </>
          ) : (
            <Link className="accent" to="/pricing">
              {t('查看订阅方案', 'View plans')}
            </Link>
          )}
        </div>
      </div>
      <div className="row">
        <h2>{t('订单', 'Orders')}</h2>
        <button onClick={refresh}>{t('刷新', 'Refresh')}</button>
      </div>
      <div className="card list">
        {orders.length ? (
          orders.map((o) => (
            <div className="row" key={o.id}>
              <div>
                <b>
                  {o.planId} · {o.paymentProvider || sandbox ? money(o.amount, o.currency)
                    : price(o.amount, providers.payments.some(domestic) ? o.cnyPrice : undefined,
                      providers.payments.some((key) => !domestic(key)))}
                </b>
                <small>
                  {stamp(o.createdAt)} · {o.id}
                </small>
              </div>
              <Status value={o.status} />
              {o.status === 'pending' && <button onClick={() => pay(o.id)}>{t('继续支付', 'Pay')}</button>}
            </div>
          ))
        ) : (
          <Empty />
        )}
      </div>
      <h2>{t('积分明细', 'Credit history')}</h2>
      <div className="card list">
        {ledger.map((item) => (
          <div className="row" key={item.id}>
            <div>
              {t(item.reason, item.type)}
              <small>{stamp(item.createdAt)}</small>
            </div>
            <b>
              {item.amount > 0 ? '+' : ''}
              {item.amount}
            </b>
          </div>
        ))}
      </div>
    </Layout>
  )
}
