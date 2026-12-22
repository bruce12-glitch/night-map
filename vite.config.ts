import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: ['icon.svg', 'apple-touch-icon.png'],
        manifest: {
          id: '/',
          name: 'Nightmaps — Chennai After-Dark Navigation',
          short_name: 'Nightmaps',
          description:
            'Location-aware after-dark walking routes, verified emergency help, live GPS journey sharing, and Chennai transit stops.',
          theme_color: '#06140E',
          background_color: '#06140E',
          display: 'standalone',
          start_url: '/',
          scope: '/',
          icons: [
            {
              src: '/pwa-192x192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-maskable-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
        workbox: {
          maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
          navigateFallbackDenylist: [/^\/api\//],
          globPatterns: ['**/*.{js,css,html,ico,png,svg,woff,woff2}'],
          runtimeCaching: [
            {
              urlPattern: /^https:\/\/(tile\.openstreetmap\.org|server\.arcgisonline\.com|tile\.opentopomap\.org)\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'nightmaps-map-tiles',
                expiration: {
                  maxEntries: 300,
                  maxAgeSeconds: 60 * 60 * 24 * 7,
                },
                cacheableResponse: { statuses: [0, 200] },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-cache',
                expiration: { maxEntries: 10, maxAgeSeconds: 60 * 60 * 24 * 365 },
                cacheableResponse: { statuses: [0, 200] },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'gstatic-fonts-cache',
                expiration: { maxEntries: 10, maxAgeSeconds: 60 * 60 * 24 * 365 },
                cacheableResponse: { statuses: [0, 200] },
              },
            },
          ],
        },
        devOptions: {
          enabled: true,
          type: 'module',
        },
      }),
      {
        name: 'disable-vite-client-ws',
        apply: 'serve' as const,
        transform(code: string, id: string) {
          if (id.includes('vite/dist/client/client.mjs')) {
            const patched = code.replace(
              /const transport = normalizeModuleRunnerTransport\([\s\S]*?\}\)\(\)\);/,
              'const transport = { async connect() {}, async disconnect() {}, async send() {}, async invoke() { return undefined; } };',
            );
            return {
              code: patched,
              map: null,
            };
          }
          return null;
        },
      },
      // Copies src/assets into dist/ so root-relative URLs still resolve in production builds.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build' as const,
        closeBundle(error?: Error): void {
          if (error) return;
          const distDir = path.resolve(import.meta.dirname, 'dist');
          const srcAssets = path.resolve(import.meta.dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, { recursive: true, force: true });
          }
        },
      },
    ],
    resolve: {
      dedupe: ['react', 'react-dom'],
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    optimizeDeps: {
      include: ['react', 'react-dom', 'react/jsx-runtime', '@vis.gl/react-google-maps'],
      exclude: ['maplibre-gl'],
    },
    build: {
      rolldownOptions: {
        output: {
          codeSplitting: {
            groups: [
              { name: 'firebase-firestore', test: /node_modules[\\/]@firebase[\\/]firestore|node_modules[\\/]firebase[\\/]firestore/ },
              { name: 'firebase-auth', test: /node_modules[\\/]@firebase[\\/]auth|node_modules[\\/]firebase[\\/]auth|node_modules[\\/]@firebase[\\/]app|node_modules[\\/]firebase[\\/]app|node_modules[\\/]@firebase[\\/]util/ },
              { name: 'leaflet-vendor', test: /node_modules[\\/]leaflet/ },
              { name: 'maplibre-vendor', test: /node_modules[\\/](maplibre-gl|pmtiles)/ },
              { name: 'google-maps-vendor', test: /node_modules[\\/]@vis\.gl[\\/]react-google-maps/ },
              { name: 'motion-vendor', test: /node_modules[\\/]motion/ },
            ],
          },
        },
      },
    },
    server: {
      hmr: false,
      ws: false as const,
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
