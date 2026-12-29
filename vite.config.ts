import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  // le lecteur de photos (src/lib/ocr) tourne dans un worker qui importe des modules
  worker: { format: 'es' },
  plugins: [
    react(),
    VitePWA({
      registerType: 'prompt',
      includeAssets: ['icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png'],
      manifest: {
        name: 'Carbuvolt',
        short_name: 'Carbuvolt',
        description: 'Suivi des pleins de la famille : litres, prix, kilométrage et photos de pompe.',
        lang: 'fr',
        display: 'standalone',
        orientation: 'portrait',
        theme_color: '#F3F1EC',
        background_color: '#F3F1EC',
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
        // Appui long sur l'icône (Android/desktop) : entrées rapides
        shortcuts: [
          {
            name: 'Saisir un plein',
            short_name: 'Plein',
            url: '/?action=new',
            icons: [{ src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' }],
          },
          {
            name: 'Saisir une recharge',
            short_name: 'Recharge',
            url: '/?action=recharge',
            icons: [{ src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' }],
          },
        ],
        launch_handler: { client_mode: 'focus-existing' },
      },
      workbox: {
        navigateFallback: 'index.html',
        // 15 Mo : le lecteur de photos se télécharge à la première lecture, pas à l'installation
        globIgnores: ['**/*.wasm', '**/*.onnx'],
      },
    }),
  ],
})
