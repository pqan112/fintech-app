import { z } from 'zod';
import {
  DecimalStringSchema,
  IsoTimestampSchema,
  MarketSymbolSchema,
  TradeSideSchema,
} from './primitives.js';

/**
 * Lesson 06: an order as the client sees it, in REST snapshots (GET /api/orders) AND in
 * ORDER_UPDATED events. Same shape in both on purpose: an event is "the order as it is now",
 * so applying it means "replace the row", never "add 0.1 to filledQuantity".
 * A full-state event can be applied twice without harm; a delta event cannot.
 *
 *   NEW ──► PARTIALLY_FILLED ──► FILLED
 *    └──────────┴──────────────► CANCELED
 */
export const ORDER_STATUSES = ['NEW', 'PARTIALLY_FILLED', 'FILLED', 'CANCELED'] as const;
export const OrderStatusSchema = z.enum(ORDER_STATUSES);

export const OrderSchema = z.object({
  id: z.string().min(1),
  symbol: MarketSymbolSchema,
  side: TradeSideSchema,
  /** Limit price. */
  price: DecimalStringSchema,
  quantity: DecimalStringSchema,
  filledQuantity: DecimalStringSchema,
  status: OrderStatusSchema,
  /**
   * +1 on every change of this order. Lets the client refuse an OLDER copy of a row it
   * already has newer data for (extra safety on top of the stream seq).
   */
  version: z.number().int().positive(),
  createdAt: IsoTimestampSchema,
  updatedAt: IsoTimestampSchema,
});

export type Order = z.infer<typeof OrderSchema>;
export type OrderStatus = z.infer<typeof OrderStatusSchema>;

/** Statuses after which an order never changes again. */
export function isFinalOrderStatus(status: OrderStatus): boolean {
  return status === 'FILLED' || status === 'CANCELED';
}
