import { Module } from '@nestjs/common';
import { OrdersModule } from '../orders/orders.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { RealtimeModule } from '../realtime/realtime.module.js';
import { TransactionEventPublisher } from './transaction-event-publisher.js';
import { TransactionsController } from './transactions.controller.js';
import { TransactionsService } from './transactions.service.js';

/**
 * Lesson 12. Transactions are WRITTEN by OrdersService (same database transaction as the
 * fill) and READ here. Dependency direction: transactions → orders → realtime.
 */
@Module({
  imports: [PrismaModule, OrdersModule, RealtimeModule],
  controllers: [TransactionsController],
  providers: [TransactionsService, TransactionEventPublisher],
})
export class TransactionsModule {}
