import vue from '@vitejs/plugin-vue'
import { defineConfig, normalizePath } from 'vite'
import { fileURLToPath } from 'node:url'

const localSample = normalizePath(fileURLToPath(new URL('./src/land/localSample.js', import.meta.url)))

export default defineConfig({
  // 在 Vite 展开文件列表之前隔离本地数据，避免打包任何样区文件。
  plugins: [
    vue(),
    {
      name: 'omit-local-sample',
      apply: 'build',
      enforce: 'pre',
      load(id) {
        if (id === localSample) return "export const sample = {}, sampleInfo = {}, sampleName = ''"
      },
    },
  ],
  base: './',
  build: { outDir: 'dist-v3' },
  server: { host: '127.0.0.1', port: 5173, strictPort: true },
  preview: { host: '127.0.0.1', port: 4173, strictPort: true },
})
