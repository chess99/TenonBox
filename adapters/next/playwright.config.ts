import { defineConfig } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import base from '../../playwright.config'

const baseURL = 'http://127.0.0.1:4193'
export default defineConfig({
  ...base,
  testDir: '../../tests',
  outputDir: '.data/e2e',
  use: { ...base.use, baseURL },
  webServer: {
    command: 'node node_modules/next/dist/bin/next start -H 127.0.0.1 -p 4193',
    url: baseURL + '/api/state',
    env: {
      DATABASE_URL: '', TENON_DATA_DIR: resolve('.data', 'e2e-' + randomUUID()),
      APP_URL: baseURL, TENON_SANDBOX: 'true', NEXT_TELEMETRY_DISABLED: '1',
    },
    reuseExistingServer: false,
  },
})
