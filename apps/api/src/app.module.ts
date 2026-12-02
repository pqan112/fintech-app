import { Module } from '@nestjs/common';
import { HealthController } from './health/health.controller.js';
import { LayoutModule } from './layout/layout.module.js';
import { OrdersModule } from './orders/orders.module.js';
import { RealtimeModule } from './realtime/realtime.module.js';
import { TransactionsModule } from './transactions/transactions.module.js';

@Module({
  imports: [RealtimeModule, OrdersModule, TransactionsModule, LayoutModule],
  controllers: [HealthController],
})
export class AppModule {}
