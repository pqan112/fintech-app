import { Module } from '@nestjs/common';
import { MARKET_DATA_PROVIDER, type MarketDataProvider } from '../market/market-data-provider.js';
import { MarketModule } from '../market/market.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { RealtimeModule } from '../realtime/realtime.module.js';
import { OrderEventPublisher } from './order-event-publisher.js';
import { OrderSimulator } from './order-simulator.js';
import { OrdersController } from './orders.controller.js';
import { OrdersService } from './orders.service.js';

/**
 * Lesson 06. Orders depend on realtime (to publish), never the other way round:
 * RealtimeModule stays database-free, so its WebSocket tests need no Postgres.
 */
@Module({
  imports: [PrismaModule, MarketModule, RealtimeModule],
  controllers: [OrdersController],
  providers: [
    OrdersService,
    OrderEventPublisher,
    {
      provide: OrderSimulator,
      useFactory: (orders: OrdersService, market: MarketDataProvider) =>
        new OrderSimulator(orders, market),
      inject: [OrdersService, MARKET_DATA_PROVIDER],
    },
  ],
  // Lesson 12: TransactionsModule listens to fills.
  exports: [OrdersService],
})
export class OrdersModule {}
