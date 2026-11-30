import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

// Nest DI relies on emitDecoratorMetadata. Vite's default transformer does not emit
// decorator metadata, so tests are compiled with SWC instead.
export default defineConfig({
  plugins: [swc.vite({ module: { type: 'es6' } })],
  test: {
    include: ['src/**/*.spec.ts'],
    environment: 'node',
  },
});
