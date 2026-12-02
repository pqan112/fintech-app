import { TransactionsPageSchema, type TransactionsPage } from '@fintech/shared';
import type { PageRequest } from '../realtime/transaction-sync';
import { getJson } from './http';

/**
 * Lesson 12: GET /api/transactions — one page of history.
 * The cursor goes back exactly as received (URLSearchParams escapes it). It is never parsed.
 */
export function fetchTransactionsPage(
  { cursor, mode, limit }: PageRequest,
  signal?: AbortSignal,
): Promise<TransactionsPage> {
  const params = new URLSearchParams({ limit: String(limit) });
  if (cursor === null) params.set('mode', mode);
  else params.set('cursor', cursor);
  return getJson(`/api/transactions?${params.toString()}`, TransactionsPageSchema, signal);
}
