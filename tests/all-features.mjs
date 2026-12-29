// 在测试副本开启全部可选功能。开发中的产品配置和构建产物都不改动。
import { execFileSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { allModules } from '../src/contracts/modules.ts'
import { copyApp } from './copy-app.mjs'

const npm = process.env.npm_execpath
if (!npm) throw Error('请使用 npm run verify:all')
const parent = resolve('.data')
mkdirSync(parent, {recursive:true})
const cwd = mkdtempSync(join(parent, 'features-'))
const env = { ...process.env, WRANGLER_SEND_METRICS:'false', TENON_MCP_WORKER:'1' }
function run(...args) {
  execFileSync(process.execPath, args, {cwd, env, stdio:'inherit', windowsHide:true})
}
try {
  copyApp(cwd)
  for (const path of ['public','cli','.dockerignore','vite.config.ts','wrangler.jsonc','tsconfig.worker.json','playwright.config.ts'])
    cpSync(path, join(cwd, path), {recursive:true})
  symlinkSync(resolve('node_modules'), join(cwd, 'node_modules'), 'junction')
  writeFileSync(join(cwd,'src/product.json'), JSON.stringify({
    brand:'TenonBox', brandZh:'榫盒', features:allModules, personalApiKeys:true,
  }))
  for (const command of ['check:arch','test','build','build:worker','test:e2e']) run(npm,'run',command)
  run('--import','tsx','--test','tests/mcp-transports.mjs')
  run('tests/worker-payments.mjs')
  run('tests/worker-editorial.mjs')
  run('tests/outbox-runtimes.mjs')
  for (const [runtime,entry] of [['node','.output/server/index.mjs'], ['d1','.output-worker/server/wrangler.json']]) {
    run('tests/chat-runtimes.mjs', runtime)
    run('tests/start-gate.mjs', runtime, entry, '--identity')
    run('tests/start-gate.mjs', runtime, entry, '--acquisition')
  }
} finally {
  rmSync(cwd, {recursive:true, force:true, maxRetries:4, retryDelay:150})
}
