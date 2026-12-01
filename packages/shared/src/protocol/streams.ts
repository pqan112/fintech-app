import { z } from 'zod';
import type { MarketSymbol } from '../market.js';
import { MarketSymbolSchema } from './primitives.js';

/**
 * Lesson 05: every server frame belongs to exactly one STREAM, and `seq` counts inside it.
 *
 *   "control"          per connection: WELCOME, SUBSCRIBED, PONG, ERROR...
 *                      seq 1, 2, 3 per socket. A new socket starts again at 1. Never replayed.
 *   "market:BTCUSDT"   per symbol, GLOBAL (same numbers for every client), kept in a server
 *                      ring buffer, so a client can ask "send me again from seq 103".
 *
 * Two streams, two counters: comparing a control seq with a market seq means nothing.
 */
export const ControlStreamSchema = z.literal('control');
export const MarketStreamSchema = z.templateLiteral(['market:', MarketSymbolSchema]);

export type ControlStream = z.infer<typeof ControlStreamSchema>;
export type MarketStream = z.infer<typeof MarketStreamSchema>;
export type StreamId = ControlStream | MarketStream;

export function marketStream(symbol: MarketSymbol): MarketStream {
  return `market:${symbol}`;
}
