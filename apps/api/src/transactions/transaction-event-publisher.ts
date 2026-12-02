import { Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import type { TransactionStreamEvent } from '@fintech/shared';
import { OrdersService, type OrderChange } from '../orders/orders.service.js';
import { ConnectionRegistry } from '../realtime/connection-registry.js';

/**
 * Lesson 12: committed fills → TRANSACTION_CREATED on the "transactions" stream.
 *
 *   OrdersService.fill (after COMMIT) ──► this ──► every open connection
 *
 * Same pattern as OrderEventPublisher: every connection gets the stream from its first frame,
 * seq comes from Postgres (transactions.seq), the frame is serialised once.
 * Published after ORDER_UPDATED of the same fill (listeners run in registration order, and
 * OrdersModule registers its publisher first), but the client must not rely on that.
 */
@Injectable()
export class TransactionEventPublisher implements OnModuleInit, OnModuleDestroy {
  private off: (() => void) | undefined;

  constructor(
    private readonly orders: OrdersService,
    private readonly registry: ConnectionRegistry,
  ) {}

  onModuleInit(): void {
    this.off = this.orders.onChange((change) => this.publish(change));
  }

  onModuleDestroy(): void {
    this.off?.();
  }

  publish({ transaction }: OrderChange): void {
    if (!transaction) return; // created / canceled: no fill, no transaction
    const event: TransactionStreamEvent = {
      type: 'TRANSACTION_CREATED',
      stream: 'transactions',
      seq: transaction.seq,
      timestamp: transaction.transaction.createdAt,
      payload: transaction.transaction,
    };
    const frame = JSON.stringify(event);
    for (const connection of this.registry.all()) connection.sendFrame(frame);
  }
}
