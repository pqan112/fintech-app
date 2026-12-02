import { z } from 'zod';
import { TransactionSchema } from '../protocol/transaction.js';
import { SeqCursorSchema } from '../protocol/server-events.js';

/**
 * Lesson 12: GET /api/transactions?limit=50&cursor=...  — HISTORY, read backwards, page by page.
 *
 *   page 1: GET /api/transactions?limit=50              → rows 1..50,   nextCursor "A"
 *   page 2: GET /api/transactions?limit=50&cursor=A     → rows 51..100, nextCursor "B"
 *   ...                                                  → hasMore false, nextCursor null
 *
 * The cursor is OPAQUE: a string the client stores and sends back, never reads or builds.
 * The server may change what is inside it without breaking any client.
 *
 * Cursor pagination is a REST feature for HISTORICAL data. New transactions arrive over the
 * WebSocket (TRANSACTION_CREATED). The client merges the two.
 */
export const TRANSACTIONS_PAGE_LIMIT = 50;
export const TRANSACTIONS_MAX_LIMIT = 100;

/**
 * "cursor" = keyset: WHERE (created_at, id) < (cursor) — stable while rows are inserted.
 * "offset" = LIMIT/OFFSET, kept ONLY as a demo of what goes wrong (duplicates on insert).
 */
export const PAGINATION_MODES = ['cursor', 'offset'] as const;
export const PaginationModeSchema = z.enum(PAGINATION_MODES);
export type PaginationMode = z.infer<typeof PaginationModeSchema>;

/**
 * Query string → typed query. Query values are always strings, hence z.coerce for limit.
 * mode only matters for the FIRST page: later pages carry their mode inside the cursor.
 */
export const TransactionsQuerySchema = z.object({
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(TRANSACTIONS_MAX_LIMIT)
    .default(TRANSACTIONS_PAGE_LIMIT),
  cursor: z.string().min(1).max(200).optional(),
  mode: PaginationModeSchema.default('cursor'),
});
export type TransactionsQuery = z.infer<typeof TransactionsQuerySchema>;

export const TransactionsPageSchema = z.object({
  /** Newest first, by (createdAt, id). */
  data: z.array(TransactionSchema),
  /** Send it back to get the next (older) page. null when there is nothing older. */
  nextCursor: z.string().min(1).nullable(),
  hasMore: z.boolean(),
  /**
   * Last "transactions" stream seq, read in the same database snapshot as data. Lets the
   * client know which TRANSACTION_CREATED events this page already contains (seq ≤ this).
   */
  seq: SeqCursorSchema,
});
export type TransactionsPage = z.infer<typeof TransactionsPageSchema>;
