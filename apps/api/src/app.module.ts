import { Module } from '@nestjs/common';
import { HealthController } from './health/health.controller.js';
import { ReadinessController } from './health/readiness.controller.js';
import { LayoutModule } from './layout/layout.module.js';
import { OrdersModule } from './orders/orders.module.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { RealtimeModule } from './realtime/realtime.module.js';
import { TransactionsModule } from './transactions/transactions.module.js';

@Module({
  imports: [PrismaModule, RealtimeModule, OrdersModule, TransactionsModule, LayoutModule],
  controllers: [HealthController, ReadinessController],
})
export class AppModule {}
