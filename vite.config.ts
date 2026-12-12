import { defineConfig } from 'vite'
export default defineConfig({
  base: '/mycraft/',
  worker: { format: 'es' },
  build: { rollupOptions: { output: { manualChunks: { three: ['three'] } } } },
})
