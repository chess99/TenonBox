import { useConfirmation } from '../components/ui/confirmation'
import { Button, buttonVariants } from '../components/ui/button'
import { Input } from '../components/ui/input'
import { useEffect, useState } from 'react'
import { domestic, expected, price } from './Pricing'
import { Link, useLocation } from '@tanstack/react-router'
import { Rights } from './Rights'
import { Coins } from 'lucide-react'
import {
  request,
  Busy,
  Retry,
  useHistoryPage,
  useRemote,
  type Order,
  Empty,
  Layout,
  Modal,
  Send,
  Status,
  date,
  money,
  stamp,
  useUi,
  values,
} from './common'

export function Checkout({ id, initial }: { id: string; initial?: Order }) {
  const {
    state: { data, sandbox, providers },
    pay,
    go,
    en,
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
      notify(
        detail.value.status === 'paid' ? t('支付成功', 'Payment successful') : t('订单已退款', 'Order refunded'),
      )
      return
    }
    if (!qr || (!detail.value && !detail.error)) return
    const timer = setTimeout(detail.reload, 4000)
    return () => clearTimeout(timer)
  }, [qr, detail.value, detail.error])
  if (!order || detail.error || order.status !== 'pending')
    return (
      <Modal title={t('确认订单', 'Checkout')} close={() => pay('')}>
        {detail.error ? <Retry {...detail} /> : <Busy />}
      </Modal>
    )
  const channels = providers.payments.filter(
    (key) => (!order.paymentProvider || order.paymentProvider === key) && (!domestic(key) || order.cnyPrice) &&
      (key !== 'creem' || order.paymentProvider === key || providers.creemOneTimePlans?.includes(order.planId) ||
        (order.interval !== 'once' && !order.manualRenewal && providers.creemAutoPlans?.includes(order.planId))),
  )
  const deviceMode = /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) ? "h5" : "pc"
  const hasDomestic = !sandbox && channels.some(domestic)
  const repeat = order.interval !== 'once'
  const period = order.interval === 'month' ? t('按月', 'monthly') : t('按年', 'yearly')
  return (
    <Modal title={t('确认订单', 'Checkout')} close={() => pay('')}>
      <div className="grid min-w-0 gap-4">
        <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-3 rounded-control bg-muted p-4">
          <div>
            <b>{order.planName ?? order.planId}</b>
            {order.credits > 0 && (
              <small className="block text-sm leading-relaxed text-muted-foreground">
                {order.credits} {t('积分', 'credits')}
              </small>
            )}
          </div>
          <h2 className="text-2xl font-semibold tracking-tight tabular-nums">
            {hasDomestic
              ? price(
                  order.amount,
                  order.cnyPrice,
                  channels.some((key) => !domestic(key)),
                )
              : money(order.amount, order.currency)}
          </h2>
        </div>
        <small className="break-all font-mono text-xs text-muted-foreground">{id}</small>
        {!sandbox && order.paymentMode && order.paymentMode !== deviceMode && (
          <p className="text-sm text-muted-foreground">
            {order.paymentMode === "pc"
              ? t("这笔订单使用电脑网站支付。可继续打开原收银台，或回到电脑完成付款。", "This order uses desktop checkout. Reopen it here or finish on your computer.")
              : t("这笔订单使用手机网站支付，请在手机上继续付款。", "This order uses mobile checkout. Continue on your phone.")}
          </p>
        )}
        {sandbox ? (
          <>
            <p>{t('沙盒支付，不会实际扣款。', 'Sandbox payment. No money will be charged.')}</p>
            <Button
              variant="default"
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
            </Button>
          </>
        ) : qr ? (
          <>
            <img
              src={qr}
              alt={t('微信支付二维码', 'WeChat Pay QR code')}
              width={245}
              className="mx-auto h-auto max-w-full rounded-control"
            />
            <p>
              {t('请用微信扫码支付，完成后此页会自动更新。', 'Scan with WeChat. This page updates after payment.')}
            </p>
            <ReturnedPayment key={id} id={id} />
            <Button variant="outline" onClick={detail.reload}>
              {t('刷新支付状态', 'Check payment status')}
            </Button>
          </>
        ) : channels.length ? (
          channels.map((key) => (
            <Button
              variant="default"
              key={key}
              disabled={busy || !detail.value || (order.paymentMode === "h5" && deviceMode === "pc")}
              onClick={() =>
                run(
                  'payments/' + key + '/session',
                  {
                    orderId: id,
                    locale: en ? "en" : "zh",
                    ...(domestic(key) && {
                      expectedAmount: order.cnyPrice,
                      mode: order.paymentMode ?? deviceMode,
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
                ((key === 'stripe' && providers.stripeAuto || key === 'creem' && providers.creemAutoPlans?.includes(order.planId)) && !order.manualRenewal
                  ? t(' · ' + period + '自动续费', ' · Renews ' + period)
                  : t(' · 仅本期', ' · One period'))}
            </Button>
          ))
        ) : (
          <p>{t('在线支付暂未开放。', 'Payments are currently unavailable.')}</p>
        )}
        <Button variant="outline" onClick={() => pay('')}>
          {t('稍后支付', 'Pay later')}
        </Button>
      </div>
    </Modal>
  )
}
// 查询以站内订单号为索引；即使地址栏带 paid/amount 等参数也不会发送。
function ReturnedPayment({ id, initialCheck = false }: { id: string; initialCheck?: boolean }) {
  const { t, refresh } = useUi()
  const [attempt, checkAgain] = useState(initialCheck ? 1 : 0)
  const [state, set] = useState<'loading' | 'paid' | 'refunded' | 'paid-awaiting-notice' | 'waiting' | 'failed' | ''>('')
  useEffect(() => {
    if (!attempt) return
    let active = true
    set('loading')
    void request('payments/status', { orderId: id }).then(result => {
      if (!active) return
      const status = result.status
      set(status === 'paid' || status === 'refunded' || status === 'paid-awaiting-notice' ? status : 'waiting')
      if (status === 'paid' || status === 'refunded') void refresh()
    }).catch(() => { if (active) set('failed') })
    return () => { active = false }
  }, [id, attempt])
  return <div className="flex min-w-0 flex-wrap items-center gap-2">
    <Button variant="outline" disabled={state === 'loading'} onClick={() => checkAgain(n => n + 1)}>
      {state === 'loading' ? t('正在查单…', 'Checking…') : t('向支付渠道查单', 'Check with payment provider')}
    </Button>
    {state && state !== 'loading' && <small role="status" className="text-muted-foreground">
      {state === 'paid' ? t('支付已确认，权益已入账。', 'Payment confirmed. Benefits have been recorded.')
        : state === 'refunded' ? t('此订单已退款。', 'This order has been refunded.')
        : state === 'paid-awaiting-notice' ? t('渠道已查到付款，本站仍需核对回执再发放权益。请勿重复支付。','The provider found your payment. Benefits are pending confirmation; do not pay again.')
        : state === 'waiting' ? t('尚无足够的付款凭据。请勿再次付款，可稍后复查。', 'Payment is not confirmed yet. Do not pay again; check later.')
        : t('未能核实这笔订单。请核对登录账户，稍后重试。', 'Could not verify this order. Check the signed-in account and try again later.')}
    </small>}
  </div>
}

export function Billing() {
  const orderParam = useLocation({select:l=>new URLSearchParams(l.searchStr).get('order')})
  const focusedOrder = orderParam && /^[a-zA-Z0-9_-]{1,128}$/.test(orderParam) ? orderParam : ''
  const focused = useRemote<Order>(focusedOrder ? 'actions/billing.order' : '',{orderId:focusedOrder})

  const ask = useConfirmation()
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
  const {
    items: ledger,
    pager: ledgerPager,
    loading: ledgerLoading,
  } = useHistoryPage('ledger', t('积分明细', 'Credit history'))
  const [returned, setReturned] = useState('')
  useEffect(() => {
    const id = new URL(location.href).searchParams.get('checkout')
    if (!sandbox && id && /^[a-zA-Z0-9_-]{1,128}$/.test(id)) setReturned(id)
  }, [sandbox])
  const renewing = plans.find((p) => p.id === s?.planId)
  return (
    <Layout
      title={t('账单与积分', 'Billing')}
      action={
        <Link to="/pricing" className={buttonVariants()}>
          {t('充值', 'Get credits')}
        </Link>
      }
    >
      <div className="grid min-w-0 gap-6">
        <div className="grid min-w-0 gap-4 md:grid-cols-2">
          <div className="flex min-w-0 flex-col gap-5 rounded-card border border-border bg-card p-5 sm:p-6">
            <small className="block text-sm leading-relaxed text-muted-foreground">
              {t('可用积分', 'Available credits')}
            </small>
            <div className="flex items-center gap-2 text-3xl font-semibold tabular-nums">
              <Coins className="size-6 text-accent-foreground" aria-hidden="true" /> {balance}
            </div>
            <small className="block text-sm leading-relaxed text-muted-foreground">
              {t('预占积分', 'Reserved credits')} {reserved}
            </small>
            <form
              className="flex min-w-0 flex-wrap items-center gap-2"
              onSubmit={(e) => run('credits.redeem', values(e))}
            >
              <Input
                className="min-w-32 flex-1"
                aria-label={t('兑换码', 'Redemption code')}
                name="code"
                placeholder={t('兑换码', 'Redemption code')}
                required
              />
              <Send variant="dark">{t('兑换', 'Redeem')}</Send>
            </form>
          </div>
          <div className="flex min-w-0 flex-col gap-5 rounded-card border border-border bg-card p-5 sm:p-6">
            <h2 className="text-xl leading-tight font-semibold tracking-tight">{t('订阅', 'Subscription')}</h2>
            {s ? (
              <>
                <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
                  {renewing?.name ?? s.planId}
                  <Status value={s.status} />
                </div>
                <span>
                  {t('有效期至', 'Valid until')} {date(s.expiresAt)}
                </span>
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  {(!s.automatic || (s.status === 'expired' && s.cancelRequested)) && (
                    <Button
                      variant="outline"
                      disabled={!renewing || (!sandbox && !providers.payments.length)}
                      onClick={() =>
                        renewing && run('billing.renew', expected(renewing), (r) => pay(r.orderId!, r.order))
                      }
                    >
                      {renewing ? t('续订', 'Renew') : t('套餐已下架', 'Plan retired')}
                    </Button>
                  )}
                  {s.automatic ? (
                    !s.cancelRequested ? (
                      <Button
                        variant="outline"
                        onClick={async () =>
                          (await ask(t('确认停止渠道自动续费？', 'Stop automatic renewal at the payment provider?'))) &&
                          run('payments/' + (s.provider === 'creem' ? 'creem' : 'stripe') + '/cancel')
                        }
                      >
                        {t('停止自动续费', 'Stop auto-renewal')}
                      </Button>
                    ) : (
                      <small className="block text-sm leading-relaxed text-muted-foreground">
                        {t('已申请停止续费', 'Cancellation requested')}
                      </small>
                    )
                  ) : (
                    s.status === 'active' && (
                      <Button
                        variant="outline"
                        onClick={async () =>
                          (await ask(
                            t(
                              '确认取消订阅？本期权益将保留至到期日。',
                              'Cancel subscription? Benefits remain until expiry.',
                            ),
                          )) && run('billing.cancel')
                        }
                      >
                        {t('取消订阅', 'Cancel subscription')}
                      </Button>
                    )
                  )}
                </div>
              </>
            ) : (
              <Link
                className="w-fit font-semibold text-accent-foreground underline-offset-4 hover:underline"
                to="/pricing"
              >
                {t('查看订阅方案', 'View plans')}
              </Link>
            )}
          </div>
        </div>
        {returned && <section className="grid gap-2 rounded-card border border-border bg-card p-5">
          <h2 className="font-semibold">{t('支付回跳核对', 'Checkout return')}</h2>
          <code className="break-all text-xs">{returned}</code>
          <ReturnedPayment key={returned} id={returned} initialCheck />
        </section>}
        {focusedOrder && <section className="grid gap-2 rounded-card border border-border bg-card p-5">
          <h2 className="font-semibold">{t('订单详情','Order details')}</h2>
          {focused.value ? <div><code>{focused.value.id}</code> · <Status value={focused.value.status}/></div> : <p>{focused.error ?
            t('无法查看该订单。','That order is not available.') : t('正在读取…','Reading…')}</p>}
        </section>}
        <Rights />
        {membership && (
          <article className="flex min-w-0 flex-col gap-5 rounded-card border border-border bg-card p-5 sm:p-6">
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
              <h2 className="text-xl leading-tight font-semibold tracking-tight">
                {membership.name} ·{' '}
                {membership.source === 'trial'
                  ? t('受邀试用', 'Invited trial')
                  : membership.source === 'gift'
                    ? t('赠送会员', 'Gift membership')
                    : t('兑换会员', 'Redeemed membership')}
              </h2>
              <Status value={membership.status} />
            </div>
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
              <span>
                {t('本次发放', 'Latest grant')} {membership.credits} {t('积分', 'credits')}
              </span>
              <span>
                {t('有效期至', 'Valid until')} {stamp(membership.expiresAt)}
              </span>
            </div>
          </article>
        )}
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
          <h2 className="text-xl leading-tight font-semibold tracking-tight">{t('订单', 'Orders')}</h2>
          <Button variant="outline" onClick={refresh}>
            {t('刷新', 'Refresh')}
          </Button>
        </div>
        <ul
          aria-label={t('订单', 'Orders')}
          className="min-w-0 divide-y divide-border overflow-hidden rounded-card border border-border bg-card"
        >
          {orders.length
            ? orders.map((o) => (
                <li className="flex min-w-0 flex-wrap items-center gap-3 px-4 py-3 sm:px-6" key={o.id}>
                  <div className="min-w-36 flex-1">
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
                    <small className="block text-sm leading-relaxed text-muted-foreground">
                      {stamp(o.createdAt)} · {o.id}
                    </small>
                  </div>
                  <Status value={o.status} />
                  {!sandbox && o.id !== returned && o.status === 'pending' && o.paymentProvider &&
                    ['stripe', 'creem', 'paypal', 'wechat', 'alipay'].includes(o.paymentProvider) && <ReturnedPayment id={o.id} />}
                  {o.status === 'pending' && (
                    <Button variant="outline" onClick={() => pay(o.id, o)}>
                      {t('继续支付', 'Pay')}
                    </Button>
                  )}
                </li>
              ))
            : !loading && (
                <li>
                  <Empty />
                </li>
              )}
        </ul>
        {orderPager}
        <h2 id="credit-history" className="scroll-mt-20 text-xl leading-tight font-semibold tracking-tight">{t('积分明细', 'Credit history')}</h2>
        <ul
          aria-label={t('积分明细', 'Credit history')}
          className="min-w-0 divide-y divide-border overflow-hidden rounded-card border border-border bg-card"
        >
          {!ledger.length && !ledgerLoading && (
            <li>
              <Empty />
            </li>
          )}
          {ledger.map((item) => (
            <li
              className="flex min-w-0 flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6"
              key={item.id}
            >
              <div>
                {t(item.reason, item.type)}
                <small className="block text-sm leading-relaxed text-muted-foreground">
                  {stamp(item.createdAt)}
                </small>
              </div>
              <b>
                {item.amount > 0 ? '+' : ''}
                {item.amount}
              </b>
            </li>
          ))}
        </ul>
        {ledgerPager}
      </div>
    </Layout>
  )
}
