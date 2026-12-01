import { Module } from '@nestjs/common';
import { MarketModule } from '../market/market.module.js';
import { CommandHandler } from './command-handler.js';
import { ConnectionRegistry } from './connection-registry.js';
import { MarketEventPublisher } from './market-event-publisher.js';
import { RealtimeGateway } from './realtime.gateway.js';

@Module({
  imports: [MarketModule],
  providers: [RealtimeGateway, ConnectionRegistry, CommandHandler, MarketEventPublisher],
})
export class RealtimeModule {}
