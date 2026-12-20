// @module billing
import { domestic } from "./domestic.ts"
import { cancelCreem } from "./creem-subscriptions.ts"
import { merchantRefund } from "./merchant-refund.ts"
import { adminStripeRefund } from "./stripe-refunds.ts"
import { cancel } from "./subscriptions.ts"
import { HttpError } from "../platform/storage.ts"
import { ensure, object } from "./http.ts"
// @end
import { runModel } from "./models.ts" // @only ai
// @module billing
import { reconcileCheckout } from "./checkout-status.ts"
import { checkout, webhook } from "./payments.ts"
import { providers, type Mutate, type ProviderEnv } from "./types.ts"
// @end
export { providers, type ProviderEnv } from "./types.ts"

// @module billing
export async function provider(req: Request, env: ProviderEnv, mutate: Mutate, ip = "unknown"): Promise<Response> {
  try {
    const path = new URL(req.url).pathname
    const raw = await req.text()
    ensure(raw.length <= 256 * 1024, "请求体过大", 413)
    if (path === "/api/ai/run") return Response.json(await runModel(env, mutate, object(JSON.parse(raw)))) // @only ai
    if (path === "/api/payments/status") {
      const input = object(JSON.parse(raw))
      ensure(Object.keys(input).length === 1 && typeof input.orderId === "string" && input.orderId.length <= 128, "请提供本站订单号", 400)
      return Response.json(await reconcileCheckout(env, mutate, input.orderId))
    }
    const otherRefund = /^\/api\/payments\/(creem|paypal|wechat|alipay)\/refund$/.exec(path)
    if (otherRefund) {
      const input = object(JSON.parse(raw)), channel = otherRefund[1] as 'creem' | 'paypal' | 'alipay' | 'wechat'
      ensure(input.action === 'record' || providers(env).payments.includes(channel), '该支付渠道未启用', 409)
      return Response.json(await merchantRefund(env, mutate, channel, input))
    }
    if (path === "/api/payments/stripe/refund") {
      const input = object(JSON.parse(raw))
      ensure(input.action === "record" || providers(env).payments.includes("stripe"), "Stripe 未启用", 409)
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
    ensure(match && providers(env).payments.includes(match[1]), "支付渠道未启用", 404)
    if (match[1] === "alipay" || match[1] === "wechat") {
      return await domestic(req, raw, env, mutate, match[1], match[2] === "webhook", ip)
    }
    const result = match[2] === "session"
      ? await checkout(match[1], env, mutate, object(JSON.parse(raw)).orderId, object(JSON.parse(raw)).locale)
      : await webhook(match[1], req, raw, env, mutate)
    return Response.json(result)
  } catch (error) {
    if (error instanceof HttpError || error instanceof Error && "status" in error) throw error
    if (error instanceof SyntaxError) throw new HttpError(400, "无效的 JSON 数据")
    throw new HttpError(502, "外部服务暂时不可用")
  }
}
// @end
