import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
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
});
