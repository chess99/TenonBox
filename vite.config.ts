import { resolve } from 'node:path'
import { defineConfig } from 'vite'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import { nitro } from 'nitro/vite'
import react from '@vitejs/plugin-react'

export default defineConfig(({ mode }) => {
  const worker = mode === 'worker'
  return {
    plugins: [tanstackStart(), nitro({
      preset: worker ? 'cloudflare_module' : 'node_server',
      renderer: false,
      compatibilityDate: '2026-01-01',
      cloudflare: {deployConfig:true, nodeCompat:true},
      output: {dir: resolve(worker ? '.output-worker' : '.output')},
      plugins: [resolve(worker ? 'src/platform/worker-cron.ts' : 'src/platform/node-start.ts')],
      routeRules: { '/**': { headers: { 'referrer-policy':'no-referrer','x-frame-options':'DENY','x-content-type-options':'nosniff' } } },
    }), react()],
    ssr: { external: ['cloudflare:workers'] },
    resolve: { alias: {'#tenon/runtime': resolve('src/platform/runtime.' + (worker ? 'worker' : 'node') + '.server.ts')}, dedupe: ['react','react-dom','@tanstack/react-router'] },
    server: { host:'127.0.0.1', port:5173, strictPort:true, fs:{deny:['.env*','.dev.vars*','*.sqlite*','*.db*','*.pem','**/.git/**','**/.data/**','**/.wrangler/**']} },
  }
})
