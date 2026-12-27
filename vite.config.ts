import { defineConfig } from 'vite'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { PAGES, writePages } from './scripts/pages.mjs'
writePages(import.meta.url)
const fonts = createHash('sha256'); for (const f of ['fonts.json', 'base.pack', 'rest.pack']) fonts.update(readFileSync(new URL('public/fonts/' + f, import.meta.url)))
const headers = { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' }
export default defineConfig({
  base: './',
  define: { __FONTS__: JSON.stringify(fonts.digest('hex').slice(0, 10)) },
  worker: { format: 'es' },
  server: { port: 5199, strictPort: true, headers, watch: { ignored: ['**/core/target/**', '**/dist/**', '**/public/**'] } },
  preview: { port: 5198, strictPort: true, headers },
  build: { target: 'es2022', chunkSizeWarningLimit: 3000, rolldownOptions: { input: ['index.html', 'spot-the-edit.html', ...PAGES.map(p => p.slug + '.html')] } },
  optimizeDeps: { exclude: ['onnxruntime-web'] },
})
