import { useEffect, useState } from 'react'
import { domestic, expected, price } from './Pricing'
import { Link } from '@tanstack/react-router'
import { Rights } from './Rights'
import { Coins } from 'lucide-react'
import { Busy, Retry, useHistoryPage, useRemote, type Order, Empty, Layout, Modal, Send, Status, date, money, stamp, useUi, values } from './common'

export function Checkout({ id, initial }: { id: string; initial?: Order }) {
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
  const detail = useRemote<Order>('actions/billing.order', { orderId: id }, data)
  const order = detail.value ?? initial
  useEffect(() => {
    if (detail.value && detail.value.status !== 'pending') {
      pay('')
      void refresh()
      go(detail.value.planId === 'submission' ? '/showcase' : '/billing')
      notify(detail.value.status === 'paid' ? t('支付成功', 'Payment successful') : t('订单已退款', 'Order refunded'))
      return
    }
    if (!qr || (!detail.value && !detail.error)) return
    const timer = setTimeout(detail.reload, 4000)
    return () => clearTimeout(timer)
  }, [qr, detail.value, detail.error])
  if (!order || detail.error || order.status !== 'pending') return (
    <Modal title={t('确认订单', 'Checkout')} close={() => pay('')}>
      {detail.error ? <Retry {...detail} /> : <Busy />}
    </Modal>
  )
  const channels = providers.payments.filter(
    (key) => (!order.paymentProvider || order.paymentProvider === key) && (!domestic(key) || order.cnyPrice),
  )
  const hasDomestic = !sandbox && channels.some(domestic)
  const repeat = order.interval !== 'once'
  const period = order.interval === 'month' ? t('按月', 'monthly') : t('按年', 'yearly')
  return (
    <Modal title={t('确认订单', 'Checkout')} close={() => pay('')}>
      <div className="row">
        <div>
          <b>{order.planName ?? order.planId}</b>
          {order.credits > 0 && (
            <small>
              {order.credits} {t('积分', 'credits')}
            </small>
          )}
        </div>
        <h2>
          {hasDomestic
            ? price(
                order.amount,
                order.cnyPrice,
                channels.some((key) => !domestic(key)),
              )
            : money(order.amount, order.currency)}
        </h2>
      </div>
      <small>{id}</small>
      {sandbox ? (
        <>
          <p>{t('沙盒支付，不会实际扣款。', 'Sandbox payment. No money will be charged.')}</p>
          <button
            className="primary"
            disabled={busy || !detail.value}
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
          <img
            src={qr}
            alt={t('微信支付二维码', 'WeChat Pay QR code')}
            width={245}
            style={{ alignSelf: 'center', maxWidth: '100%' }}
          />
          <p>
            {t('请用微信扫码支付，完成后此页会自动更新。', 'Scan with WeChat. This page updates after payment.')}
          </p>
          <button onClick={detail.reload}>{t('刷新支付状态', 'Check payment status')}</button>
        </>
      ) : channels.length ? (
        channels.map((key) => (
          <button
            className="primary"
            key={key}
            disabled={busy || !detail.value}
            onClick={() =>
              run(
                'payments/' + key + '/session',
                {
                  orderId: id,
                  ...(domestic(key) && {
                    expectedAmount: order.cnyPrice,
                    mode: /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) ? 'h5' : 'pc',
                  }),
                },
                (r) => {
                  if (r.qr) setQR(r.qr)
                  else if (r.url && key === 'wechat') {
                    const link = document.createElement('a')
                    link.referrerPolicy = 'origin'
                    link.href = r.url
                    link.click()
                  } else if (r.url) location.assign(r.url)
                },
              )
            }
          >
            {key === 'alipay' ? t('支付宝', 'Alipay') : key === 'wechat' ? t('微信支付', 'WeChat Pay') : key}
            {' · '}
            {domestic(key) ? money(order.cnyPrice!, 'CNY') : money(order.amount)}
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
      data: { plans, membership, subscription: s, balance, reserved },
      providers,
      sandbox,
    },
    run,
    t,
    pay,
    refresh,
  } = useUi()
  const { items: orders, pager: orderPager, loading } = useHistoryPage('orders', t('订单', 'Orders'))
  const { items: ledger, pager: ledgerPager } = useHistoryPage('ledger', t('积分明细', 'Credit history'))
  const renewing = plans.find((p) => p.id === s?.planId)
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
                {renewing?.name ?? s.planId}
                <Status value={s.status} />
              </div>
              <span>
                {t('有效期至', 'Valid until')} {date(s.expiresAt)}
              </span>
              <div className="group">
                {(!s.automatic || (s.status === 'expired' && s.cancelRequested)) && (
                  <button
                    disabled={!renewing || (!sandbox && !providers.payments.length)}
                    onClick={() => renewing && run('billing.renew', expected(renewing), (r) => pay(r.orderId!, r.order))}
                  >
                    {renewing ? t('续订', 'Renew') : t('套餐已下架', 'Plan retired')}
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
      <Rights />
      {membership && (
        <article className="card stack">
          <div className="row">
            <h2>
              {membership.name} ·{' '}
              {membership.source === 'trial' ? t('受邀试用', 'Invited trial') : membership.source === 'gift'
                ? t('赠送会员', 'Gift membership')
                : t('兑换会员', 'Redeemed membership')}
            </h2>
            <Status value={membership.status} />
          </div>
          <div className="row">
            <span>
              {t('本次发放', 'Latest grant')} {membership.credits} {t('积分', 'credits')}
            </span>
            <span>
              {t('有效期至', 'Valid until')} {stamp(membership.expiresAt)}
            </span>
          </div>
        </article>
      )}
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
                  {o.planName ?? o.planId} ·{' '}
                  {o.paymentProvider || sandbox
                    ? money(o.amount, o.currency)
                    : price(
                        o.amount,
                        providers.payments.some(domestic) ? o.cnyPrice : undefined,
                        providers.payments.some((key) => !domestic(key)),
                      )}
                </b>
                <small>
                  {stamp(o.createdAt)} · {o.id}
                </small>
              </div>
              <Status value={o.status} />
              {o.status === 'pending' && <button onClick={() => pay(o.id, o)}>{t('继续支付', 'Pay')}</button>}
            </div>
          ))
        ) : (
          !loading && <Empty />
        )}
      </div>
      {orderPager}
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
      {ledgerPager}
    </Layout>
  )
}
