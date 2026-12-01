import { Module } from '@nestjs/common';
import { MarketModule } from '../market/market.module.js';
import { CommandHandler } from './command-handler.js';
import { ConnectionRegistry } from './connection-registry.js';
import { MarketEventPublisher } from './market-event-publisher.js';
import { MarketSnapshotController } from './market-snapshot.controller.js';
import { RealtimeGateway } from './realtime.gateway.js';

@Module({
  imports: [MarketModule],
  controllers: [MarketSnapshotController],
  providers: [RealtimeGateway, ConnectionRegistry, CommandHandler, MarketEventPublisher],
  // Lesson 06: OrdersModule publishes ORDER_UPDATED to these connections.
  exports: [ConnectionRegistry],
})
export class RealtimeModule {}
