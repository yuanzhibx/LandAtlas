import vue from '@vitejs/plugin-vue'
import { defineConfig, loadEnv } from 'vite'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const workspace = env.VITE_WMS_WORKSPACE || 'salinity_v2'
  const proxy = {
    '/api': env.API_TARGET || 'http://127.0.0.1:8080',
    ['/geoserver/' + workspace + '/wms']: {
      target: env.GEOSERVER_TARGET || 'http://127.0.0.1:8081',
      changeOrigin: true
    }
  }
  return {
    plugins: [vue()],
    server: { host: '127.0.0.1', port: 5173, strictPort: true, proxy },
    preview: { host: '127.0.0.1', port: 4173, strictPort: true, proxy }
  }
})
