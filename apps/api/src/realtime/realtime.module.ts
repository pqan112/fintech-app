import { Module } from '@nestjs/common';
import { CommandHandler } from './command-handler.js';
import { ConnectionRegistry } from './connection-registry.js';
import { RealtimeGateway } from './realtime.gateway.js';
import { StubMarketFeed } from './stub-market-feed.js';

@Module({
  providers: [RealtimeGateway, ConnectionRegistry, CommandHandler, StubMarketFeed],
})
export class RealtimeModule {}
