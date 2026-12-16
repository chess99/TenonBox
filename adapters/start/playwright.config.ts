import { defineConfig } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import base from '../../playwright.config'

const baseURL = 'http://127.0.0.1:4194'
export default defineConfig({
  ...base,
  testDir: '../../tests',
  outputDir: '.data/e2e',
  use: { ...base.use, baseURL },
  webServer: {
    command: 'node serve.mjs',
    url: baseURL + '/api/state',
    env: {
      DATABASE_URL: '', TENON_DATA_DIR: resolve('.data', 'e2e-' + randomUUID()),
      APP_URL: baseURL, TENON_SANDBOX: 'true', PORT: '4194', HOST: '127.0.0.1',
    },
    reuseExistingServer: false,
  },
})
