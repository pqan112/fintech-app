import { existsSync } from 'node:fs';
import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

// Lesson 06: TEST_DATABASE_URL comes from apps/api/.env. Test workers inherit process.env.
if (existsSync('.env')) process.loadEnvFile('.env');

// Nest DI relies on emitDecoratorMetadata. Vite's default transformer does not emit
// decorator metadata, so tests are compiled with SWC instead.
export default defineConfig({
  plugins: [swc.vite({ module: { type: 'es6' } })],
  test: {
    include: ['src/**/*.spec.ts'],
    environment: 'node',
    // Lesson 06: brings the test database to the latest migration once per run.
    globalSetup: ['./vitest.global-setup.ts'],
    // Database tests truncate shared tables: never run two spec files against it at once.
    fileParallelism: false,
  },
});
