import { Controller, Get } from '@nestjs/common';
import type { OrdersSnapshotResponse } from '@fintech/shared';
import { OrdersService } from './orders.service.js';

/**
 * Lesson 06: GET /api/orders — the REST snapshot of the orders stream.
 * The client calls it on every (re)connect and after a gap, then applies ORDER_UPDATED
 * frames with seq > snapshot.seq.
 */
@Controller('orders')
export class OrdersController {
  constructor(private readonly orders: OrdersService) {}

  @Get()
  snapshot(): Promise<OrdersSnapshotResponse> {
    return this.orders.snapshot();
  }
}
