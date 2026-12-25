import { domestic } from "../../providers/domestic.ts"
import { cancelCreem } from "../../providers/creem-subscriptions.ts"
import { merchantRefund } from "../../providers/merchant-refund.ts"
import { adminStripeRefund } from "../../providers/stripe-refunds.ts"
import { cancel } from "../../providers/subscriptions.ts"
import { ensure, object } from "../../providers/http.ts"
import { cancelPurchase, reconcileCheckout } from "../../providers/checkout-status.ts"
import { checkout, webhook } from "../../providers/payments.ts"
import { paymentConfig } from './config.ts'
import type { ProviderModule } from '../../providers/types.ts'

export const handle: ProviderModule['handle'] = async (path, req, raw, env, mutate, ip) => {
  if (path === '/api/payments/cancel') {
    const { orderId } = object(JSON.parse(raw))
    ensure(typeof orderId === 'string' && !!orderId && orderId.length<=128, '请提供本站订单号',400)
    return Response.json(await cancelPurchase(env,mutate,orderId))
  }
  if (path === "/api/payments/status") {
    const input = object(JSON.parse(raw))
    ensure(Object.keys(input).length === 1 && typeof input.orderId === "string" && input.orderId.length <= 128, "请提供本站订单号", 400)
    return Response.json(await reconcileCheckout(env, mutate, input.orderId))
  }
  const otherRefund = /^\/api\/payments\/(creem|paypal|wechat|alipay)\/refund$/.exec(path)
  if (otherRefund) {
    const input = object(JSON.parse(raw)), channel = otherRefund[1] as 'creem' | 'paypal' | 'alipay' | 'wechat'
    ensure(input.action === 'record' || paymentConfig(env).settlementChannels.includes(channel), '该支付渠道未启用', 409)
    return Response.json(await merchantRefund(env, mutate, channel, input))
  }
  if (path === "/api/payments/stripe/refund") {
    const input = object(JSON.parse(raw))
    ensure(input.action === "record" || paymentConfig(env).settlementChannels.includes("stripe"), "Stripe 未启用", 409)
    return Response.json(await adminStripeRefund(env, mutate, input))
  }
  if (path === "/api/payments/creem/cancel") {
    ensure(env.CREEM_API_KEY, 'Creem 未配置', 404)
    return Response.json(await cancelCreem(env,mutate))
  }
  if (path === "/api/payments/stripe/cancel") {
    ensure(env.STRIPE_SECRET_KEY, "Stripe 未启用", 404)
    return Response.json(await cancel(env, mutate))
  }
  const match = path.match(/^\/api\/payments\/(stripe|creem|paypal|alipay|wechat)\/(session|webhook)$/)
  const channels = paymentConfig(env)
  ensure(match && (match[2] === "session" ? channels.payments : channels.settlementChannels).includes(match[1]), "支付渠道未启用", 404)
  if (match[1] === "alipay" || match[1] === "wechat") {
    return await domestic(req, raw, env, mutate, match[1], match[2] === "webhook", ip)
  }
  if (match[2] === 'webhook') return Response.json(await webhook(match[1], req, raw, env, mutate))
  const { orderId, locale } = object(JSON.parse(raw))
  return Response.json(await checkout(match[1], env, mutate, orderId, locale))
}
