import { resolve } from 'node:path'

/** @type {import('next').NextConfig} */
const config = {
  outputFileTracingRoot: resolve(import.meta.dirname, '../..'),
  serverExternalPackages: ['pg', 'mysql2'],
  poweredByHeader: false,
  devIndicators: false,
  htmlLimitedBots: /.*/,
  async headers() {
    return [{
      source: '/:path*',
      headers: [
        { key: 'X-Frame-Options', value: 'DENY' },
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'Referrer-Policy', value: 'no-referrer' },
      ],
    }]
  },
}
export default config
