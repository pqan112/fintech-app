import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { WsAdapter } from '@nestjs/platform-ws';
import { AppModule } from './app.module.js';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule);
  app.setGlobalPrefix('api');
  // Native WebSocket (library `ws`) instead of Nest's default Socket.IO adapter.
  app.useWebSocketAdapter(new WsAdapter(app));
  const port = Number(process.env.PORT ?? 4000);
  await app.listen(port);
  Logger.log(`API listening on http://localhost:${port}/api`, 'Bootstrap');
  Logger.log(`WebSocket on ws://localhost:${port}/ws`, 'Bootstrap');
}

void bootstrap();
