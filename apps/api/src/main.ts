import { existsSync } from 'node:fs';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { createWsAdapter } from './realtime/ws-adapter.js';

async function bootstrap(): Promise<void> {
  // Lesson 06: DATABASE_URL from apps/api/.env (git-ignored). Node 24 reads .env natively.
  if (existsSync('.env')) process.loadEnvFile('.env');
  const app = await NestFactory.create(AppModule);
  app.setGlobalPrefix('api');
  // Native WebSocket (library `ws`) instead of Nest's default Socket.IO adapter.
  // Our adapter hands every raw frame to the gateway, which validates it (see ws-adapter.ts).
  app.useWebSocketAdapter(createWsAdapter(app));
  // Run onModuleDestroy on Ctrl+C: closes the DB pool, stops the simulators.
  app.enableShutdownHooks();
  const port = Number(process.env.PORT ?? 4000);
  await app.listen(port);
  Logger.log(`API listening on http://localhost:${port}/api`, 'Bootstrap');
  Logger.log(`WebSocket on ws://localhost:${port}/ws`, 'Bootstrap');
}

void bootstrap();
