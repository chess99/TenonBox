import { resolve } from 'node:path'
import { defineConfig } from 'vite'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  publicDir: resolve(import.meta.dirname, '../../public'),
  plugins: [tanstackStart(), react()],
  resolve: { dedupe: ['react', 'react-dom', '@tanstack/react-router'] },
  server: {
    host: '127.0.0.1', port: 3100, strictPort: true,
    fs: {
      allow: [resolve(import.meta.dirname, '../..')],
      deny: ['.env*', '.dev.vars*', '*.sqlite*', '*.db*', '*.pem', '**/.git/**', '**/.data/**', '**/.wrangler/**'],
    },
  },
})
