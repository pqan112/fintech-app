import { Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import type { OrderStreamEvent } from '@fintech/shared';
import { ConnectionRegistry } from '../realtime/connection-registry.js';
import { OrdersService, type OrderChange } from './orders.service.js';

/**
 * Lesson 06: committed order changes → ORDER_UPDATED on the "orders" stream.
 *
 *   OrdersService (after COMMIT) ──► this ──► every open connection
 *
 * Every connection gets the orders stream from its first frame on, no SUBSCRIBE needed
 * (there are no users yet: "my orders" = all orders). That is why the client may fetch the
 * REST snapshot right after WELCOME: from then on, no change can slip past it.
 *
 * seq is NOT counted here: it is OrderEvent.seq from Postgres, assigned inside the
 * transaction. So it survives a restart, unlike the in-memory market seq.
 */
@Injectable()
export class OrderEventPublisher implements OnModuleInit, OnModuleDestroy {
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

  publish({ seq, order }: OrderChange): void {
    const event: OrderStreamEvent = {
      type: 'ORDER_UPDATED',
      stream: 'orders',
      seq,
      timestamp: order.updatedAt,
      payload: order,
    };
    const frame = JSON.stringify(event); // serialised once, sent to everyone
    for (const connection of this.registry.all()) connection.sendFrame(frame);
  }
}
