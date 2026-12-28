import react from '@vitejs/plugin-react';
import { loadEnv, type Plugin } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import { defineConfig } from 'vitest/config';
import flightsHandler from './api/flights.ts';
import gasHandler from './api/gas.ts';
import hiltonNearbyHandler from './api/hilton-nearby.ts';
import hotelsHandler from './api/hotels.ts';
import quotaHandler from './api/quota.ts';
import routeHandler from './api/route.ts';

function apiProxyPlugin(): Plugin {
  return {
    name: 'local-api-proxy',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const urlPath = req.url?.split('?')[0];
        if (!urlPath || !urlPath.startsWith('/api/')) {
          next();
          return;
        }

        try {
          if (urlPath === '/api/flights') {
            await flightsHandler(req, res);
            return;
          }
          if (urlPath === '/api/hotels') {
            await hotelsHandler(req, res);
            return;
          }
          if (urlPath === '/api/hilton-nearby') {
            await hiltonNearbyHandler(req, res);
            return;
          }
          if (urlPath === '/api/gas') {
            await gasHandler(req, res);
            return;
          }
          if (urlPath === '/api/route') {
            await routeHandler(req, res);
            return;
          }
          if (urlPath === '/api/quota') {
            await quotaHandler(req, res);
            return;
          }
        } catch (err) {
          res.statusCode = 500;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(
            JSON.stringify({
              error: err instanceof Error ? err.message : 'Internal proxy error',
            }),
          );
          return;
        }

        next();
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  if (env.SERPAPI_KEY && !process.env.SERPAPI_KEY) {
    process.env.SERPAPI_KEY = env.SERPAPI_KEY;
  }
  if (env.SERPAPI_CYCLE_START_DAY && !process.env.SERPAPI_CYCLE_START_DAY) {
    process.env.SERPAPI_CYCLE_START_DAY = env.SERPAPI_CYCLE_START_DAY;
  }
  if (env.SERPAPI_WEEKLY_LIMIT && !process.env.SERPAPI_WEEKLY_LIMIT) {
    process.env.SERPAPI_WEEKLY_LIMIT = env.SERPAPI_WEEKLY_LIMIT;
  }
  if (env.SERPAPI_RESERVE_BUFFER && !process.env.SERPAPI_RESERVE_BUFFER) {
    process.env.SERPAPI_RESERVE_BUFFER = env.SERPAPI_RESERVE_BUFFER;
  }
  if (env.SERPAPI_STRICT_QUOTA && !process.env.SERPAPI_STRICT_QUOTA) {
    process.env.SERPAPI_STRICT_QUOTA = env.SERPAPI_STRICT_QUOTA;
  }
  if (env.EIA_API_KEY && !process.env.EIA_API_KEY) {
    process.env.EIA_API_KEY = env.EIA_API_KEY;
  }
  if (env.GOOGLE_PLACES_API_KEY && !process.env.GOOGLE_PLACES_API_KEY) {
    process.env.GOOGLE_PLACES_API_KEY = env.GOOGLE_PLACES_API_KEY;
  }

  return {
    plugins: [
      react(),
      apiProxyPlugin(),
      VitePWA({
        registerType: 'autoUpdate',
        injectRegister: 'auto',
        includeAssets: [
          'icons/icon.svg',
          'icons/apple-touch-icon-180x180.png',
          'icons/pwa-192x192.png',
          'icons/pwa-512x512.png',
          'icons/pwa-maskable-512x512.png',
        ],
        manifest: {
          id: '/',
          name: 'Travel Cost & Hilton Honors Optimizer',
          short_name: 'Travel Optimizer',
          description:
            'Compare Drive, Fly Budget, and Fly Standard trips side-by-side with 2026 Hilton Honors Diamond & Amex Surpass rules.',
          theme_color: '#104C97',
          background_color: '#FFFFFF',
          display: 'standalone',
          orientation: 'any',
          scope: '/',
          start_url: '/',
          icons: [
            {
              src: '/icons/pwa-192x192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/icons/pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/icons/pwa-maskable-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
            {
              src: '/icons/icon.svg',
              sizes: 'any',
              type: 'image/svg+xml',
              purpose: 'any',
            },
          ],
        },
        workbox: {
          skipWaiting: true,
          clientsClaim: true,
          globPatterns: ['**/*.{js,css,html,svg,png,ico,woff2}'],
          navigateFallbackDenylist: [/^\/api\//],
          runtimeCaching: [
            {
              urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
              handler: 'StaleWhileRevalidate',
              options: {
                cacheName: 'google-fonts-stylesheets',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-webfonts',
                expiration: {
                  maxEntries: 20,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: ({ url }) =>
                url.pathname.startsWith('/api/') && url.pathname !== '/api/quota',
              handler: 'NetworkFirst',
              options: {
                cacheName: 'api-live-cache',
                networkTimeoutSeconds: 5,
                expiration: {
                  maxEntries: 40,
                  maxAgeSeconds: 60 * 60 * 6,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
          ],
        },
        devOptions: {
          enabled: true,
          type: 'module',
        },
      }),
    ],
    server: {
      host: '127.0.0.1',
      port: 5173,
      strictPort: true,
    },
    test: {
      environment: 'node',
      include: ['src/**/*.test.ts', 'tests/**/*.test.ts'],
    },
  };
});
