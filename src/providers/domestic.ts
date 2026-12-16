import { execute } from "../domain/index.ts"
import { ensure, https, object, string } from "./http.ts"
import { paymentQR } from "./qr.ts"
import type { Mutate, ProviderEnv } from "./types.ts"

type Channel = "alipay" | "wechat"
type Notice = { number: string; trade: string; total: number; refund: boolean; mode?: "pc" | "h5" }
type Bill = { number: string; total: number; subject: string; mode: "pc" | "h5"; origin: string }
const bytes = (text: string) => new TextEncoder().encode(text)
const rsa = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }
const now = () => Math.floor(Date.now() / 1000)
const nonce = () => crypto.randomUUID().replaceAll("-", "")

function unbase64(encoded: string) {
  try { return Uint8Array.from(atob(encoded), c => c.charCodeAt(0)) }
  catch { throw Object.assign(new Error("签名数据格式不正确"), { status: 400 }) }
}
async function key(value: string, secret: boolean) {
  const der = unbase64(value.replace(/-----(BEGIN|END) (PRIVATE|PUBLIC) KEY-----|\\n|\s/g, ""))
  const key = await crypto.subtle.importKey(secret ? "pkcs8" : "spki", der, rsa, false, [secret ? "sign" : "verify"])
  ensure((key.algorithm as RsaKeyAlgorithm).modulusLength === 2048, "支付密钥必须为 RSA-2048", 503)
  return key
}

async function sign(privateKey: string, message: string) {
  const signature = await crypto.subtle.sign(rsa, await key(privateKey, true), bytes(message))
  return btoa(String.fromCharCode(...new Uint8Array(signature)))
}
async function verify(publicKey: string, signature: string, message: string) {
  const valid = await crypto.subtle.verify(rsa, await key(publicKey, false), unbase64(signature), bytes(message))
  ensure(valid, "支付签名无效", 400)
}

function canonical(params: Record<string, string>) {
  return Object.keys(params).sort().map(k => k + "=" + params[k]).join("&")
}

async function alipay(env: ProviderEnv, bill: Bill) {
  const wap = bill.mode === "h5"
  const params = {
    app_id: env.ALIPAY_APP_ID!, sign_type: "RSA2", format: "JSON", charset: "utf-8", version: "1.0",
    method: wap ? "alipay.trade.wap.pay" : "alipay.trade.page.pay",
    timestamp: new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 19).replace("T", " "),
    notify_url: bill.origin + "/api/payments/alipay/webhook", return_url: bill.origin + "/billing",
    biz_content: JSON.stringify({
      out_trade_no: bill.number, total_amount: (bill.total / 100).toFixed(2), subject: bill.subject,
      product_code: wap ? "QUICK_WAP_WAY" : "FAST_INSTANT_TRADE_PAY",
    }),
  }
  const signature = await sign(env.ALIPAY_PRIVATE_KEY!, canonical(params))
  return "https://openapi.alipay.com/gateway.do?" + new URLSearchParams({ ...params, sign: signature })
}

// 支付宝表单金额为元字符串，拆分整数和小数，避免浮点取整。
function cents(value: string) {
  ensure(/^\d{1,8}(\.\d{1,2})?$/.test(value), "支付宝金额格式错误", 400)
  const [units, fraction = ""] = value.split(".")
  return Number(units) * 100 + Number(fraction.padEnd(2, "0"))
}

async function aliNotice(env: ProviderEnv, raw: string): Promise<Notice | null> {
  const form = new URLSearchParams(raw)
  const fields: Record<string, string> = Object.create(null)
  for (const [key, value] of form) {
    ensure(/^[a-zA-Z0-9_]+$/.test(key) && !Object.hasOwn(fields, key), "回调参数格式错误", 400)
    fields[key] = value
  }
  const { sign, sign_type, ...params } = fields
  ensure(sign && sign_type === "RSA2" && params.charset?.toLowerCase() === "utf-8", "回调签名参数无效", 400)
  await verify(env.ALIPAY_PUBLIC_KEY!, sign, canonical(params))
  ensure(params.app_id === env.ALIPAY_APP_ID && params.seller_id === env.ALIPAY_SELLER_ID &&
    params.notify_type === "trade_status_sync", "应用、商家或通知类型不符", 400)
  for (const name of ["currency", "trans_currency", "settle_currency"]) {
    ensure(!params[name] || params[name] === "CNY", "支付币种不符", 400)
  }
  const total = cents(params.total_amount)
  const refund = params.trade_status === "TRADE_CLOSED"
  if (refund && (!params.refund_fee || cents(params.refund_fee) !== total)) return null
  if (!refund && !["TRADE_SUCCESS", "TRADE_FINISHED"].includes(params.trade_status)) return null
  ensure(/^\d{1,64}$/.test(params.trade_no), "交易标识无效", 400)
  return { number: params.out_trade_no, trade: params.trade_no, total, refund }
}

async function wxVerify(env: ProviderEnv, headers: Headers, raw: string) {
  const stamp = headers.get("wechatpay-timestamp")
  const random = headers.get("wechatpay-nonce")
  const signature = headers.get("wechatpay-signature")
  const type = headers.get("wechatpay-signature-type")
  ensure(stamp && /^\d+$/.test(stamp) && Math.abs(now() - Number(stamp)) <= 300 && random && signature &&
    (!type || type === "WECHATPAY2-SHA256-RSA2048") && headers.get("wechatpay-serial") === env.WECHAT_PUBLIC_KEY_ID,
    "微信支付签名参数无效", 400)
  await verify(env.WECHAT_PUBLIC_KEY!, signature, stamp + "\n" + random + "\n" + raw + "\n")
}

async function wechat(env: ProviderEnv, bill: Bill, ip: string) {
  const h5 = bill.mode === "h5"
  const path = "/v3/pay/transactions/" + (h5 ? "h5" : "native")
  const random = nonce(), stamp = now()
  const data = JSON.stringify({
    appid: env.WECHAT_APP_ID, mchid: env.WECHAT_MCH_ID, description: bill.subject, out_trade_no: bill.number,
    notify_url: bill.origin + "/api/payments/wechat/webhook", amount: { total: bill.total, currency: "CNY" },
    ...(h5 && { scene_info: { payer_client_ip: ip.replace(/^::ffff:/i, ""), h5_info: { type: "Wap" } } }),
  })
  const signature = await sign(env.WECHAT_PRIVATE_KEY!, ["POST", path, stamp, random, data, ""].join("\n"))
  const auth = `WECHATPAY2-SHA256-RSA2048 mchid="${env.WECHAT_MCH_ID}",nonce_str="${random}",timestamp="${stamp}",serial_no="${env.WECHAT_CERT_SERIAL}",signature="${signature}"`
  const response = await fetch("https://api.mch.weixin.qq.com" + path, {
    method: "POST", body: data, redirect: "error", signal: AbortSignal.timeout(15000),
    headers: { Authorization: auth, "Wechatpay-Serial": env.WECHAT_PUBLIC_KEY_ID!,
      Accept: "application/json", "Content-Type": "application/json", "User-Agent": "TenonBox/1" },
  })
  const raw = await response.text()
  await wxVerify(env, response.headers, raw)
  ensure(response.ok, "微信支付下单失败，请核对商户配置")
  const reply = object(JSON.parse(raw))
  if (h5) {
    const url = https(reply.h5_url)
    ensure(url.hostname === "wx.tenpay.com" || url.hostname === "wxpay.weixin.qq.com")
    url.searchParams.set("redirect_url", bill.origin + "/billing")
    return url.href
  }
  const code = string(reply.code_url)
  const target = new URL(code)
  ensure(code.length <= 134 && target.protocol === "weixin:" && target.host === "wxpay" &&
    ["/bizpayurl", "/bizpayurl/up"].includes(target.pathname) && target.searchParams.has("pr"))
  return code
}

async function wxNotice(env: ProviderEnv, headers: Headers, raw: string): Promise<Notice | null> {
  await wxVerify(env, headers, raw)
  const event = object(JSON.parse(raw))
  const refund = event.event_type === "REFUND.SUCCESS"
  if (!refund && event.event_type !== "TRANSACTION.SUCCESS") return null
  const resource = object(event.resource)
  ensure(event.resource_type === "encrypt-resource" && resource.algorithm === "AEAD_AES_256_GCM" &&
    resource.original_type === (refund ? "refund" : "transaction"), "微信回调类型无效", 400)
  const key = await crypto.subtle.importKey("raw", bytes(env.WECHAT_API_V3_KEY!), "AES-GCM", false, ["decrypt"])
  const plain = await crypto.subtle.decrypt({
    name: "AES-GCM", iv: bytes(string(resource.nonce)), additionalData: bytes(typeof resource.associated_data === "string" ? resource.associated_data : ""),
  }, key, unbase64(string(resource.ciphertext))).catch(() => null)
  ensure(plain, "微信回调解密失败", 400)
  const payload = object(JSON.parse(new TextDecoder().decode(plain)))
  const amount = object(payload.amount)
  ensure(payload.mchid === env.WECHAT_MCH_ID && Number.isSafeInteger(amount.total) &&
    (amount.currency === "CNY" || refund && amount.currency === undefined), "商户、金额或币种不符", 400)
  if (refund) {
    ensure(payload.refund_status === "SUCCESS" && payload.refund_id, "退款通知无效", 400)
    if (amount.refund !== amount.total) return null
  } else {
    ensure(payload.appid === env.WECHAT_APP_ID && payload.trade_state === "SUCCESS" &&
      (payload.trade_type === "MWEB" || payload.trade_type === "NATIVE"), "交易状态不符", 400)
  }
  return { number: string(payload.out_trade_no), trade: string(payload.transaction_id), total: amount.total as number,
    refund, mode: refund ? undefined : payload.trade_type === "MWEB" ? "h5" : "pc" }
}

async function session(channel: Channel, env: ProviderEnv, mutate: Mutate, input: Record<string, unknown>, ip: string) {
  const origin = https(env.APP_URL).origin
  const mode = input.mode
  ensure(mode === "pc" || mode === "h5", "请选择网站支付类型", 400)
  if (channel === "wechat" && mode === "h5") {
    const address = ip.includes(":") ? "[" + ip + "]" : ip
    ensure(/^[a-f0-9.:]+$/i.test(ip) && URL.canParse("https://" + address), "缺少客户端 IP 地址", 400)
  }
  const row = await mutate((s, ctx) => {
    const row = s.orders.find(o => o.id === input.orderId && o.userId === ctx.user?.id)
    ensure(row, "订单不存在", 404)
    ensure(row.status === "pending", "订单已结束", 409)
    ensure(row.cnyPrice && row.cnyPrice === input.expectedAmount, "请刷新后确认人民币价格", 409)
    if (row.checkout) {
      ensure(row.checkout.provider === channel && row.checkout.mode === mode, "订单已绑定其他支付方式", 409)
      if (row.checkout.url && ctx.now < (row.checkout.expiresAt ?? 0)) return row
      ensure(ctx.now - row.checkout.startedAt > 30_000, "正在创建支付会话", 409)
    }
    row.currency = "CNY"
    row.amount = row.cnyPrice
    row.checkout = { provider: channel, automatic: false, key: row.checkout?.key ?? nonce(), startedAt: ctx.now, mode }
    return row
  }, { orderId: input.orderId })
  const active = row.checkout!
  const format = (url: string) => channel === "wechat" && mode === "pc" ? { qr: paymentQR(url) } : { url }
  if (active.url) return format(active.url)
  const bill = { origin, mode, number: active.key, total: row.amount, subject: "TenonBox " + row.planId } as const
  const url = channel === "alipay" ? await alipay(env, bill) : await wechat(env, bill, ip)
  await mutate((s, ctx) => {
    const order = s.orders.find(o => o.id === row.id && o.userId === ctx.user?.id)
    ensure(order?.status === "pending" && order.checkout?.key === active.key &&
      order.checkout.startedAt === active.startedAt, "订单状态已改变", 409)
    order.checkout.url = url
    order.checkout.expiresAt = ctx.now + (channel === "wechat" && mode === "pc" ? 110 * 60_000 : 4 * 60_000)
  }, { orderId: row.id })
  return format(url)
}

export async function domestic(req: Request, raw: string, env: ProviderEnv, mutate: Mutate,
                               channel: Channel, webhook: boolean, ip: string) {
  if (!webhook) {
    // 仅接受由指定的直连反向代理重写的单一 X-Real-IP，忽略任意转发链。
    if (channel === "wechat" && env.WECHAT_TRUSTED_PROXY_IP && ip === env.WECHAT_TRUSTED_PROXY_IP) {
      ip = req.headers.get("x-real-ip")?.trim() ?? ""
    }
    return Response.json(await session(channel, env, mutate, object(JSON.parse(raw)), ip))
  }
  const ali = channel === "alipay"
  const expected = ali ? "application/x-www-form-urlencoded" : "application/json"
  ensure(req.headers.get("content-type")?.split(";")[0].toLowerCase().trim() === expected, "回调格式错误", 415)
  const info = ali ? await aliNotice(env, raw) : await wxNotice(env, req.headers, raw)
  if (info) {
    ensure(/^[a-f0-9]{32}$/.test(info.number), "商户订单号格式不正确", 400)
    await mutate((s, ctx) => {
      ensure(ctx.user === null, "仅允许支付回调", 403)
      const order = s.orders.find(o => o.checkout?.provider === channel && o.checkout.key === info.number)
      ensure(order?.currency === "CNY" && order.amount === info.total &&
        (!info.mode || order.checkout?.mode === info.mode), "回执与人民币订单不符", 409)
      const reference = channel + ":" + info.trade
      if (info.refund) {
        ensure(order.reference === reference, "退款与原支付不符，等待原支付回执", 409)
        execute(s, ctx, "system.refund", { orderId: order.id })
      } else execute(s, ctx, "system.pay", { orderId: order.id, amount: info.total, currency: "CNY", reference })
    }, { checkoutKey: info.number })
  }
  return ali ? new Response("success") : new Response(null, { status: 204 })
}
