import type { TestContext } from "node:test"
import { execute, initial, view, type Context, type User } from "../domain/index.ts"
import { provider, providers, type ProviderEnv } from "./index.ts"

export const env: ProviderEnv = {
  APP_URL: "https://app.invalid", PAYMENT_TEST_MODE: "true",
  STRIPE_SECRET_KEY: "stripe", STRIPE_WEBHOOK_SECRET: "stripe-hook",
  CREEM_API_KEY: "creem", CREEM_WEBHOOK_SECRET: "creem-hook", CREEM_PRODUCTS: '{"spark":"prod_1"}',
  PAYPAL_CLIENT_ID: "merchant", PAYPAL_CLIENT_SECRET: "secret", PAYPAL_WEBHOOK_ID: "hook",
  OPENAI_API_KEY: "my-secret", GEMINI_API_KEY: "my-gemini",
  IMAGE_PUT_URL: "https://store.invalid/write", IMAGE_WRITE_TOKEN: "write", IMAGE_PUBLIC_URL: "https://cdn.invalid/",
}
export const user: User = { id: "a", role: "user", verified: true, createdAt: 0, name: "test", email: "a@example.org" }
type Reply = (url: string, options: RequestInit) => unknown
export function setup(t: TestContext, reply: Reply, recurring = false, extra: ProviderEnv = {}) {
  const settings = { ...env, STRIPE_AUTO_RENEW: String(recurring), ...extra }
  let state = initial()
  const ctx: Context = { now: Date.now(), sandbox: false, user, users: [user], providers: providers(settings) }
  const run = (name: string, args: object) =>
    execute(state, ctx, name, { ...args }) as Record<string, string>
  run("system.signup", {})
  const { orderId } = run("billing.checkout", { planId: recurring ? "studio-month" : "spark" })
  const mock = t.mock.method(globalThis, "fetch", async (url: string, opts: RequestInit) => {
    const result = await reply(String(url), opts)
    return result instanceof Response ? result : Response.json(result)
  })
  t.after(() => mock.mock.restore())
  const send = (path: string, body: unknown, headers = {}) => {
    const req = new Request("https://app.invalid/api/" + path, { method: "POST", headers, body: JSON.stringify(body) })
    return provider(req, settings, async fn => {
      const draft = structuredClone(state)
      const result = fn(draft, { ...ctx, user: path.endsWith("/webhook") ? null : user })
      state = draft
      return result
    })
  }
  const open = (p: string) => send("payments/" + p + "/session", { orderId })
  return { ctx, mock, orderId, send, open, run, state: () => view(state, ctx) }
}
