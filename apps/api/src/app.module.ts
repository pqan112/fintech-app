import { Module } from '@nestjs/common';
import { HealthController } from './health/health.controller.js';
import { OrdersModule } from './orders/orders.module.js';
import { RealtimeModule } from './realtime/realtime.module.js';

@Module({
  imports: [RealtimeModule, OrdersModule],
  controllers: [HealthController],
})
export class AppModule {}
