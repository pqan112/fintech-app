import { z } from 'zod';
import type { MarketSymbol } from '../market.js';
import { MarketSymbolSchema } from './primitives.js';

/**
 * Lesson 05: every server frame belongs to exactly one STREAM, and `seq` counts inside it.
 *
 *   "control"          per connection: WELCOME, SERVER_TIME, SIMULATOR_STATUS, ERROR.
 *                      seq 1, 2, 3 per socket. A new socket starts again at 1. Never replayed.
 *   "market:BTCUSDT"   per symbol, GLOBAL (same numbers for every client), kept in a server
 *                      ring buffer, so a client can ask "send me again from seq 103".
 *
 *   "orders"           Lesson 06. ONE stream for all orders. Its seq is OrderEvent.seq, a
 *                      Postgres sequence written in the same transaction as the order change,
 *                      so it survives a server restart. No replay buffer: a gap = new REST snapshot.
 *
 *   "transactions"     Lesson 12. One stream for all transactions (fills). Its seq is
 *                      transactions.seq, a Postgres sequence written in the same transaction as
 *                      the fill. A gap = refetch the newest REST page and merge it.
 *
 * Different streams, different counters: comparing a control seq with a market seq means nothing.
 */
export const ControlStreamSchema = z.literal('control');
export const MarketStreamSchema = z.templateLiteral(['market:', MarketSymbolSchema]);
export const OrdersStreamSchema = z.literal('orders');
export const TransactionsStreamSchema = z.literal('transactions');

export type ControlStream = z.infer<typeof ControlStreamSchema>;
export type MarketStream = z.infer<typeof MarketStreamSchema>;
export type OrdersStream = z.infer<typeof OrdersStreamSchema>;
export type TransactionsStream = z.infer<typeof TransactionsStreamSchema>;
export type StreamId = ControlStream | MarketStream | OrdersStream | TransactionsStream;

export function marketStream(symbol: MarketSymbol): MarketStream {
  return `market:${symbol}`;
}
