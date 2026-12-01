import react from '@vitejs/plugin-react';
import { defaultClientConditions, defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  resolve: {
    // 'source' makes Vite import @fintech/shared straight from its TypeScript source,
    // so shared changes hot-reload without a rebuild. The api uses the compiled dist instead.
    conditions: ['source', ...defaultClientConditions],
  },
  server: {
    port: 5173,
    proxy: {
      // Same-origin in dev: the browser calls /api, Vite forwards it to Nest. No CORS needed.
      '/api': 'http://localhost:4000',
      // ws: true lets Vite forward the HTTP Upgrade handshake, then pipe frames both ways.
      '/ws': { target: 'ws://localhost:4000', ws: true },
    },
  },
});
