import { configuredOrigin } from '../contracts/site-origin.ts'
import { sandbox, type Settings } from './model.ts'

// This is a local configuration check, never a provider or delivery check.
export function accountMail(env: Settings) {
  if (sandbox(env)) return { mode: 'sandbox' } as const
  const from = env.EMAIL_FROM?.trim(), key = env.RESEND_API_KEY?.trim()
  const app = configuredOrigin(env)
  const mailbox = from?.match(/^(?:[^<>\u0000-\u001f\u007f]+ <([^<>]+)>|([^<>]+))$/)
  const address = mailbox?.[1] ?? mailbox?.[2]
  if (!app || !from || !address || address.length > 254 ||
      !/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(address) ||
      !key || !/^[!-~]{8,2048}$/.test(key)) return { mode: 'unavailable' } as const
  try {
    const url = new URL(app)
    if (!/^https:\/\/[^/?#\\\s]+\/?$/i.test(app) || url.protocol !== 'https:' ||
        url.username || url.password || url.pathname !== '/' || url.search || url.hash ||
        app.includes('@')) return { mode: 'unavailable' } as const
    return { mode: 'configured', origin: url.origin, from, key } as const
  } catch {
    return { mode: 'unavailable' } as const
  }
}
