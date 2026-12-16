import {defineConfig} from '@playwright/test'
import {randomUUID} from 'node:crypto'

const baseURL = 'http://127.0.0.1:4186'
export default defineConfig({
  testDir:'tests', testMatch:'*.spec.ts', workers:1,
  outputDir:'.data/e2e', reporter:'list',
  use:{ baseURL, locale:'zh-CN', viewport:{width:1440,height:950},
    channel:process.env.PLAYWRIGHT_CHANNEL || undefined,
    screenshot:'only-on-failure', trace:'retain-on-failure' },
  webServer:{
    command:'node dist/server/platform/node.js', url:baseURL+'/api/state',
    env:{PORT:'4186', HOST:'127.0.0.1', TENON_DATA_DIR:'.data/test-'+randomUUID(),
      DATABASE_URL:'', TENON_SANDBOX:'true', APP_URL:baseURL},
    reuseExistingServer:false,
  }
})
