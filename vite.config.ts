import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

// 版本號：建置時間（台灣時間），顯示在設定頁最下方，方便確認手機上是不是最新版
const BUILD = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 16).replace('T', ' ')

export default defineConfig({
  define: { __BUILD__: JSON.stringify(BUILD) },
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: null,
      // 離線：讀取過的資料、地圖圖磚、相簿縮圖都留在手機上，沒訊號時顯示最後一次的內容
      workbox: {
        navigateFallback: '/index.html',
        importScripts: ['push-sw.js'],
        runtimeCaching: [
          {
            urlPattern: ({ url, request }) => url.hostname.endsWith('.supabase.co') && url.pathname.startsWith('/rest/v1/') && request.method === 'GET',
            handler: 'NetworkFirst',
            options: {
              cacheName: 'tourweb-api', networkTimeoutSeconds: 6,
              expiration: { maxEntries: 400, maxAgeSeconds: 30 * 86400 },
              cacheableResponse: { statuses: [200] },
            },
          },
          {
            urlPattern: ({ url }) => url.hostname.endsWith('.supabase.co') && url.pathname.startsWith('/functions/v1/gdrive/image'),
            handler: 'CacheFirst',
            options: { cacheName: 'tourweb-photos', expiration: { maxEntries: 300, maxAgeSeconds: 30 * 86400 }, cacheableResponse: { statuses: [200] } },
          },
          {
            urlPattern: ({ url }) => url.hostname.endsWith('tile.openstreetmap.org'),
            handler: 'CacheFirst',
            options: { cacheName: 'tourweb-tiles', expiration: { maxEntries: 800, maxAgeSeconds: 30 * 86400 }, cacheableResponse: { statuses: [0, 200] } },
          },
        ],
      },
      manifest: {
        name: 'TOURWEB 旅行助手',
        short_name: 'TOURWEB',
        lang: 'zh-Hant',
        display: 'standalone',
        start_url: '/',
        background_color: '#ffffff',
        theme_color: '#1f6f8b',
        icons: [
          { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
        ],
      },
    }),
  ],
})
