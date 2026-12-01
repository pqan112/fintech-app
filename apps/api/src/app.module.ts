import { Module } from '@nestjs/common';
import { HealthController } from './health/health.controller.js';
import { RealtimeModule } from './realtime/realtime.module.js';

@Module({
  imports: [RealtimeModule],
  controllers: [HealthController],
})
export class AppModule {}
