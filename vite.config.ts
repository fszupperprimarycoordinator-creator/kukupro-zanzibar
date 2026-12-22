import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  // Relative paths: the build works from any folder on any static host.
  base: './',
  plugins: [
    react(),
    VitePWA({
      registerType: 'prompt',
      includeAssets: ['icon.svg'],
      workbox: { globIgnores: ['**/html2canvas*', '**/purify*'], globPatterns: ['**/*.{js,css,html,svg,png,webmanifest}'], maximumFileSizeToCacheInBytes: 3_000_000 },
      manifest: {
        name: 'KukuPro Zanzibar', short_name: 'KukuPro', description: 'Poultry farm records that work offline',
        lang: 'sw', start_url: './', scope: './', display: 'standalone', background_color: '#f6f1e6', theme_color: '#0b4a5c',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
    }),
  ],
})
