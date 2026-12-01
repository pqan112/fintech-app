import { z } from 'zod';
import { MarketSymbolSchema } from '../protocol/primitives.js';
import {
  OrderBookPayloadSchema,
  PriceUpdatePayloadSchema,
  SeqCursorSchema,
} from '../protocol/server-events.js';

/**
 * Lesson 06: GET /api/market/snapshot?symbol=BTCUSDT
 *
 * The latest state of ONE market stream, valid up to and including `seq`.
 * The client applies it, then only applies WebSocket frames with seq > snapshot.seq.
 *
 * `epoch` says which server process produced `seq`. Market seq lives in memory and restarts
 * at 1 with the server: a snapshot from another epoch cannot be combined with our frames.
 */
export const MarketSnapshotResponseSchema = z.object({
  epoch: z.string().min(1),
  symbol: MarketSymbolSchema,
  seq: SeqCursorSchema,
  quote: PriceUpdatePayloadSchema.nullable(),
  book: OrderBookPayloadSchema.nullable(),
});

export type MarketSnapshotResponse = z.infer<typeof MarketSnapshotResponseSchema>;
