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
