import { Module } from '@nestjs/common';
import { MarketModule } from '../market/market.module.js';
import { MetricsController } from '../observability/metrics.controller.js';
import { ServerMetrics } from '../observability/server-metrics.js';
import { CommandHandler } from './command-handler.js';
import { ConnectionRegistry } from './connection-registry.js';
import { MarketEventPublisher } from './market-event-publisher.js';
import { MarketSnapshotController } from './market-snapshot.controller.js';
import { RealtimeGateway } from './realtime.gateway.js';

@Module({
  imports: [MarketModule],
  // Lesson 14: metrics live here because the realtime path is what they measure.
  controllers: [MarketSnapshotController, MetricsController],
  providers: [
    RealtimeGateway,
    ConnectionRegistry,
    CommandHandler,
    MarketEventPublisher,
    ServerMetrics,
  ],
  // Lesson 06: OrdersModule publishes ORDER_UPDATED to these connections.
  exports: [ConnectionRegistry],
})
export class RealtimeModule {}
