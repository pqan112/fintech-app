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
      // Socket.IO: HTTP long-polling requests AND the WebSocket upgrade both go to /ws.
      // ws: true lets Vite forward the Upgrade handshake, then pipe frames both ways.
      '/ws': { target: 'http://localhost:4000', ws: true },
    },
  },
});
