import { compareTransactionsNewestFirst, type Transaction } from '@fintech/shared';

export interface MergeResult {
  /** Newest first. The SAME array as `existing` when nothing was added (no re-render). */
  rows: readonly Transaction[];
  added: number;
  /** Incoming rows already in the list (or twice in incoming): dropped. */
  duplicates: number;
}

/**
 * Lesson 12: the one way rows enter the transaction list, from ANY source:
 *   - a REST page (head refetch or an older page),
 *   - a live TRANSACTION_CREATED event.
 *
 * Two rules make the sources safe to mix:
 *   1. dedupe by id: a fill that arrived live AND is inside the next REST page shows once;
 *   2. insert by sort key (createdAt, id), never "push to the top": a live event that was
 *      delayed, or a refetched head page, lands where it belongs.
 *
 * Both lists are sorted, so this is the merge step of merge sort: O(existing + incoming),
 * no full re-sort. A new array is returned (immutable update) so Zustand sees the change.
 */
export function mergeNewestFirst(
  existing: readonly Transaction[],
  incoming: readonly Transaction[],
): MergeResult {
  const known = new Set(existing.map((t) => t.id));
  const fresh: Transaction[] = [];
  for (const t of incoming) {
    if (known.has(t.id)) continue;
    known.add(t.id); // also catches the same id twice inside `incoming`
    fresh.push(t);
  }
  const duplicates = incoming.length - fresh.length;
  if (fresh.length === 0) return { rows: existing, added: 0, duplicates };

  fresh.sort(compareTransactionsNewestFirst);
  const rows: Transaction[] = new Array<Transaction>(existing.length + fresh.length);
  let i = 0;
  let j = 0;
  let k = 0;
  while (i < existing.length && j < fresh.length) {
    rows[k++] =
      compareTransactionsNewestFirst(existing[i]!, fresh[j]!) <= 0 ? existing[i++]! : fresh[j++]!;
  }
  while (i < existing.length) rows[k++] = existing[i++]!;
  while (j < fresh.length) rows[k++] = fresh[j++]!;
  return { rows, added: fresh.length, duplicates };
}
