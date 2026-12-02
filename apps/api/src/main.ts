import { existsSync } from 'node:fs';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { createIoAdapter, SOCKET_PATH } from './realtime/socket-io-adapter.js';

async function bootstrap(): Promise<void> {
  // Lesson 06: DATABASE_URL from apps/api/.env (git-ignored). Node 24 reads .env natively.
  if (existsSync('.env')) process.loadEnvFile('.env');
  const app = await NestFactory.create(AppModule);
  app.setGlobalPrefix('api');
  // Socket.IO (Nest's IoAdapter) with our policy: path, size limit, heartbeat, Origin check.
  app.useWebSocketAdapter(createIoAdapter(app));
  // Run onModuleDestroy on Ctrl+C: closes the DB pool, stops the simulators.
  app.enableShutdownHooks();
  const port = Number(process.env.PORT ?? 4000);
  await app.listen(port);
  Logger.log(`API listening on http://localhost:${port}/api`, 'Bootstrap');
  Logger.log(`Socket.IO on http://localhost:${port}${SOCKET_PATH}`, 'Bootstrap');
}

void bootstrap();
