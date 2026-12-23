import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

/** API origin for the dev server and `vite preview` proxies (E2E sets its own port). */
const apiTarget = process.env.ANNMITRA_API_URL ?? 'http://localhost:4000';

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: 'script-defer',
      includeAssets: ['icons/icon.svg'],
      manifest: {
        name: 'AnnMitra',
        short_name: 'AnnMitra',
        description: 'Rescue surplus food: people, then animals, then soil.',
        lang: 'en',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        background_color: '#FFF8F0',
        theme_color: '#C2541C',
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          {
            src: '/icons/icon-maskable-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        // The app shell only. API responses hold personal data and are never cached
        // (PHASE-2 §6); map tiles follow the OpenStreetMap tile policy and are not cached.
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api\//],
        runtimeCaching: [],
        cleanupOutdatedCaches: true,
      },
    }),
  ],
  server: {
    port: 5173,
    // Forward API calls to the local server during development (same origin for cookies).
    proxy: { '/api': apiTarget },
  },
  build: {
    // React, the router, TanStack Query, Framer Motion, i18next and Zod form the entry chunk
    // (about 215 kB gzipped); route pages and Leaflet are split out and load on demand.
    chunkSizeWarningLimit: 750,
  },
  preview: {
    port: 4173,
    proxy: { '/api': apiTarget },
  },
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.{js,jsx}'],
    setupFiles: ['src/test/setup.js'],
    css: false,
    restoreMocks: true,
    // Each worker runs its own jsdom; the default (one per core) can exhaust memory on an
    // 8 GiB machine and make full-app tests time out (PHASE-4 release report §14.1).
    maxWorkers: 2,
  },
});
