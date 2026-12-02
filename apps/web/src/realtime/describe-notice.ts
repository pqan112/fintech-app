import { assertNever } from '@fintech/shared';
import type { OrderNotice } from './order-sync';
import type { SyncNotice } from './stream-sync';
import type { TransactionNotice } from './transaction-sync';

/** Debug-log text for recovery notices (moved out of useConnection in Lesson 07). */
export function describeNotice(n: SyncNotice): string {
  switch (n.kind) {
    case 'gap':
      return `market:${n.symbol} Expected ${n.expected}, Received ${n.received}, GAP DETECTED → RESYNC from ${n.expected}`;
    case 'duplicate':
      return `market:${n.symbol} seq ${n.received} already applied (expected ${n.expected}): duplicate ignored`;
    case 'replayed':
      return `market:${n.symbol} REPLAYED ${n.fromSeq}..${n.toSeq}: stream LIVE again`;
    case 'replay-unavailable':
      return `market:${n.symbol} replay unavailable (buffer holds ${n.oldestSeq}..${n.lastSeq}) → GET /api/market/snapshot`;
    case 'resync-failed':
      return `market:${n.symbol} RESYNC failed (${n.error}) → GET /api/market/snapshot`;
    case 'snapshot':
      return `market:${n.symbol} REST snapshot (${n.reason}) at seq ${n.seq}: dropped ${n.dropped} held frames ≤ ${n.seq}, applied ${n.applied} → LIVE`;
    case 'snapshot-failed':
      return `market:${n.symbol} snapshot request failed (${n.error}), retry in ${n.retryInMs} ms`;
    case 'snapshot-ignored':
      return `market:${n.symbol} snapshot from another server epoch ignored`;
    case 'epoch-changed':
      return 'server epoch changed (restart): every stream seq reset';
    case 'pending-overflow':
      return `market:${n.symbol} too many held frames, dropped them (recovery continues)`;
    default:
      return assertNever(n);
  }
}

export function describeOrderNotice(n: OrderNotice): string {
  switch (n.kind) {
    case 'snapshot':
      return `orders REST snapshot at seq ${n.seq} (${n.orders} orders): dropped ${n.dropped} buffered events ≤ ${n.seq}, applied ${n.applied} → LIVE`;
    case 'gap':
      return `orders Expected ${n.expected}, Received ${n.received}, GAP DETECTED → new REST snapshot`;
    case 'duplicate':
      return `orders seq ${n.seq} already applied: duplicate ignored`;
    case 'snapshot-failed':
      return `orders snapshot request failed (${n.error}), retry in ${n.retryInMs} ms`;
    default:
      return assertNever(n);
  }
}

export function describeTransactionNotice(n: TransactionNotice): string {
  switch (n.kind) {
    case 'head':
      return n.reset
        ? `transactions head page at seq ${n.seq} does not reach our newest row (HOLE): list reset to ${n.rows} rows`
        : `transactions head page at seq ${n.seq}: ${n.rows} rows, ${n.added} new, ${n.duplicates} duplicates dropped → LIVE`;
    case 'page':
      return `transactions older page: ${n.rows} rows, ${n.added} new, ${n.duplicates} duplicates dropped${n.hasMore ? '' : ', end of history'}`;
    case 'gap':
      return `transactions Expected ${n.expected}, Received ${n.received}, GAP DETECTED → refetch head page`;
    case 'fetch-failed':
      return `transactions ${n.what} request failed (${n.error})${n.retryInMs === null ? '' : `, retry in ${n.retryInMs} ms`}`;
    default:
      return assertNever(n);
  }
}
