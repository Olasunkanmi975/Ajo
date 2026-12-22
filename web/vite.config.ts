import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

const DEFAULT_SITE_URL = 'https://ajo-stellar.vercel.app';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', '');
  const rawSiteUrl =
    env.VITE_SITE_URL ||
    (env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${env.VERCEL_PROJECT_PRODUCTION_URL}` : '') ||
    DEFAULT_SITE_URL;
  const siteUrl = rawSiteUrl.replace(/\/+$/, '');

  return {
    plugins: [
      react(),
      {
        name: 'inject-site-url',
        transformIndexHtml(html) {
          return html.replace(/%SITE_URL%/g, siteUrl);
        },
      },
    ],
    define: {
      global: 'globalThis',
    },
    build: {
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (!id.includes('node_modules')) return undefined;
            const normalized = id.replace(/\\/g, '/');

            if (
              normalized.includes('/react/') ||
              normalized.includes('/react-dom/') ||
              normalized.includes('/react-router') ||
              normalized.includes('/scheduler/')
            ) {
              return 'vendor-react';
            }

            if (normalized.includes('/@stellar/freighter-api/')) {
              return 'stellar-freighter';
            }

            if (
              normalized.includes('/smart-account-kit/') ||
              normalized.includes('/smart-account-kit-bindings/') ||
              normalized.includes('/@simplewebauthn/')
            ) {
              return 'vendor-passkey';
            }

            if (
              normalized.includes('/@stellar/stellar-sdk/lib/esm/xdr/') ||
              normalized.includes('/@stellar/stellar-sdk/lib/esm/base/strkey.js') ||
              normalized.includes('/@stellar/stellar-sdk/lib/esm/base/util/base64.js') ||
              normalized.includes('/@stellar/stellar-sdk/lib/esm/base/util/checksum.js') ||
              normalized.includes('/@stellar/js-xdr/')
            ) {
              return 'stellar-xdr';
            }

            if (normalized.includes('/@stellar/stellar-sdk/')) {
              return 'stellar-sdk';
            }

            if (
              normalized.includes('/@noble/') ||
              normalized.includes('/@exodus/') ||
              normalized.includes('/bignumber.js/') ||
              normalized.includes('/buffer/')
            ) {
              return 'vendor-crypto';
            }

            return 'vendor-misc';
          },
        },
      },
    },
  };
});
