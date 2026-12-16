import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  build: { outDir: 'dist/client' },
  server: {
    host: '127.0.0.1', port: 5173, strictPort: true,
    fs: { deny: ['.env*', '.dev.vars*', '*.sqlite*', '*.db*', '*.pem', '**/.git/**', '**/.data/**', '**/.wrangler/**'] }
  }
})
