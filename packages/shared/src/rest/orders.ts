import { z } from 'zod';
import { OrderSchema } from '../protocol/order.js';
import { SeqCursorSchema } from '../protocol/server-events.js';

/**
 * Lesson 06: GET /api/orders
 *
 * The newest orders, read in the SAME database transaction as `seq` (the last OrderEvent
 * seq). So the list contains exactly the changes 1..seq: every ORDER_UPDATED with
 * seq <= snapshot.seq is already inside, every one with seq > snapshot.seq is not.
 */
export const OrdersSnapshotResponseSchema = z.object({
  seq: SeqCursorSchema,
  /** Newest first. */
  orders: z.array(OrderSchema),
});

export type OrdersSnapshotResponse = z.infer<typeof OrdersSnapshotResponseSchema>;

/** No pagination yet (Lesson 12): the snapshot holds the newest N orders. */
export const ORDERS_SNAPSHOT_LIMIT = 50;
