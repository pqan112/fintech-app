import { z } from 'zod';
import {
  DecimalStringSchema,
  IsoTimestampSchema,
  MarketSymbolSchema,
  TradeSideSchema,
} from './primitives.js';

/**
 * Lesson 12: one execution ("fill") of an order. Written in the SAME database transaction as
 * the order fill, never changed afterwards (append-only, like a bank statement line).
 *
 * Not to be confused with a DATABASE transaction (BEGIN … COMMIT): same word, other meaning.
 *
 * Same shape in REST pages (GET /api/transactions) and in TRANSACTION_CREATED events, so the
 * client can merge both sources into one list, keyed by id.
 */
export const TransactionSchema = z.object({
  id: z.string().min(1),
  orderId: z.string().min(1),
  symbol: MarketSymbolSchema,
  side: TradeSideSchema,
  /** Execution price. */
  price: DecimalStringSchema,
  /** Quantity executed in THIS fill (not the order total). */
  quantity: DecimalStringSchema,
  /** price × quantity, computed with exact decimals on the server. */
  amount: DecimalStringSchema,
  /**
   * Millisecond precision on purpose: it is half of the pagination cursor, and the cursor
   * must round-trip through JSON and JS Date (ms) without losing digits.
   */
  createdAt: IsoTimestampSchema,
});

export type Transaction = z.infer<typeof TransactionSchema>;

/**
 * The one sort order of transactions, everywhere: newest first by (createdAt, id).
 * createdAt alone is not unique (two fills in the same ms), so id breaks ties. Without the
 * tie-breaker, "the rows after this one" is ambiguous and a page can repeat or skip rows.
 *
 * ISO strings of the same format compare like the dates they encode. Lower-case UUID strings
 * compare like Postgres compares the uuid type (byte by byte), so client and server agree.
 * Returns < 0 when a comes first (is newer).
 */
export function compareTransactionsNewestFirst(a: Transaction, b: Transaction): number {
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? 1 : -1;
  if (a.id !== b.id) return a.id < b.id ? 1 : -1;
  return 0;
}
