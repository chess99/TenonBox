import { hasStorage } from "./storage.ts"
import type { Context, DomainState } from "../domain/index.ts"
export type Mutate = <T>(fn: (state: DomainState, ctx: Context) => T) => Promise<T>
export type ProviderEnv = Partial<Record<
  "APP_URL" | "OPENAI_API_KEY" | "OPENAI_MODEL" | "OPENAI_IMAGE_MODEL" | "OPENAI_BASE_URL" |
  "GEMINI_API_KEY" | "GEMINI_MODEL" | "STRIPE_SECRET_KEY" | "STRIPE_WEBHOOK_SECRET" | "STRIPE_AUTO_RENEW" |
  "CREEM_API_KEY" | "CREEM_WEBHOOK_SECRET" | "PAYPAL_CLIENT_ID" | "PAYPAL_CLIENT_SECRET" |
  "PAYPAL_WEBHOOK_ID" | "PAYMENT_TEST_MODE" | "IMAGE_PUT_URL" | "IMAGE_WRITE_TOKEN" |
  "IMAGE_PUBLIC_URL" | "CREEM_PRODUCTS" | "S3_ENDPOINT" | "S3_REGION" | "S3_BUCKET" |
  "S3_ACCESS_KEY_ID" | "S3_SECRET_ACCESS_KEY" | "S3_PUBLIC_URL" | "S3_SESSION_TOKEN" |
  "REPLICATE_API_TOKEN" | "REPLICATE_IMAGE_VERSION" | "REPLICATE_MUSIC_VERSION" |
  "REPLICATE_VIDEO_VERSION", string>>

export function providers(env: ProviderEnv) {
  const payments: string[] = []
  const models: string[] = []
  if (env.OPENAI_API_KEY) models.push("openai")
  if (env.GEMINI_API_KEY) models.push("gemini")
  if (env.STRIPE_SECRET_KEY && env.STRIPE_WEBHOOK_SECRET) payments.push("stripe")
  if (env.PAYPAL_CLIENT_ID && env.PAYPAL_CLIENT_SECRET && env.PAYPAL_WEBHOOK_ID) payments.push("paypal")
  if (env.CREEM_API_KEY && env.CREEM_WEBHOOK_SECRET && env.CREEM_PRODUCTS) payments.push("creem")
  const images = Boolean(env.OPENAI_API_KEY && hasStorage(env))
  const replicate: string[] = []
  if (hasStorage(env) && env.REPLICATE_API_TOKEN) {
    if (env.REPLICATE_IMAGE_VERSION) replicate.push("image")
    if (env.REPLICATE_MUSIC_VERSION) replicate.push("music")
    if (env.REPLICATE_VIDEO_VERSION) replicate.push("video")
  }
  return { payments, models, images, replicate, stripeAuto: env.STRIPE_AUTO_RENEW === "true" }
}
