import {
  ORDERS_SNAPSHOT_LIMIT,
  type Order,
  type OrderStreamEvent,
  type OrdersSnapshotResponse,
} from '@fintech/shared';
import { backoffDelay } from './backoff';

/**
 * Lesson 06: REST snapshot + WebSocket incremental updates, for the "orders" stream.
 *
 *   WELCOME (new socket) ─► SYNCING: hold every ORDER_UPDATED, GET /api/orders
 *   snapshot {seq: 120, orders}
 *     ├─ orders = snapshot.orders, lastSeq = 120
 *     ├─ held 118, 119, 120 ─► dropped: the snapshot already contains them
 *     └─ held 121, 122      ─► applied in order ─► LIVE
 *   LIVE:  seq = lastSeq + 1 ─► apply      seq ≤ lastSeq ─► duplicate, ignore
 *          seq > lastSeq + 1 ─► GAP ─► SYNCING again (new snapshot)
 *
 * Why not replay like the market streams? The server keeps no orders replay buffer, and the
 * snapshot is small and exact. A gap simply means "fetch the truth again".
 * Why a snapshot on EVERY new socket? Without replay, changes made while we were offline are
 * only visible in a snapshot; waiting for the next event to reveal the hole could take minutes.
 *
 * Applying an event = replace the row, and only if its version is newer. Applying the same
 * event twice changes nothing (idempotent).
 */
export type OrderSyncStatus = 'IDLE' | 'SYNCING' | 'LIVE';

export interface OrderSyncStats {
  status: OrderSyncStatus;
  lastSeq: number | null;
  buffered: number;
  snapshots: number;
  gaps: number;
  duplicates: number;
  droppedBySnapshot: number;
}

export type OrderNotice =
  | { kind: 'snapshot'; seq: number; orders: number; dropped: number; applied: number }
  | { kind: 'gap'; expected: number; received: number }
  | { kind: 'duplicate'; seq: number }
  | { kind: 'snapshot-failed'; error: string; retryInMs: number };

export type FetchOrdersSnapshot = (signal: AbortSignal) => Promise<OrdersSnapshotResponse>;

export interface OrderSyncOptions {
  retryDelay?: (attempt: number) => number;
}

/** Above this many held events, drop them: the snapshot we are waiting for covers them. */
const MAX_BUFFERED = 1000;
const SNAPSHOT_BACKOFF = { baseMs: 500, maxMs: 10_000 };

export class OrderSync {
  private status: OrderSyncStatus = 'IDLE';
  private lastSeq: number | null = null;
  private readonly orders = new Map<string, Order>();
  private readonly buffer = new Map<number, OrderStreamEvent>();
  private fetch: AbortController | null = null;
  private fetchAttempt = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private counters = { snapshots: 0, gaps: 0, duplicates: 0, droppedBySnapshot: 0 };
  private readonly changeListeners = new Set<(orders: Order[]) => void>();
  private readonly noticeListeners = new Set<(notice: OrderNotice) => void>();
  private readonly retryDelay: (attempt: number) => number;

  constructor(
    private readonly fetchSnapshot: FetchOrdersSnapshot,
    options: OrderSyncOptions = {},
  ) {
    this.retryDelay = options.retryDelay ?? ((attempt) => backoffDelay(attempt, SNAPSHOT_BACKOFF));
  }

  /** The order list changed. Newest first, at most ORDERS_SNAPSHOT_LIMIT rows. */
  onChange(listener: (orders: Order[]) => void): () => void {
    this.changeListeners.add(listener);
    return () => this.changeListeners.delete(listener);
  }

  onNotice(listener: (notice: OrderNotice) => void): () => void {
    this.noticeListeners.add(listener);
    return () => this.noticeListeners.delete(listener);
  }

  /** A new socket is open (WELCOME): from now on no order change can slip past us. */
  start(): void {
    this.buffer.clear();
    this.sync();
  }

  handle(event: OrderStreamEvent): void {
    if (this.status !== 'LIVE' || this.lastSeq === null) {
      this.hold(event);
      return;
    }
    const expected = this.lastSeq + 1;
    if (event.seq < expected) {
      this.counters.duplicates += 1;
      this.notify({ kind: 'duplicate', seq: event.seq });
      return;
    }
    if (event.seq > expected) {
      this.counters.gaps += 1;
      this.notify({ kind: 'gap', expected, received: event.seq });
      this.hold(event);
      this.sync();
      return;
    }
    this.apply(event);
    this.emitChange();
  }

  connectionLost(): void {
    this.cancelFetch();
    this.buffer.clear();
    this.status = 'IDLE';
    // Orders and lastSeq stay on screen (stale) until the next snapshot replaces them.
  }

  dispose(): void {
    this.cancelFetch();
  }

  getOrders(): Order[] {
    return [...this.orders.values()]
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))
      .slice(0, ORDERS_SNAPSHOT_LIMIT);
  }

  getStats(): OrderSyncStats {
    return {
      status: this.status,
      lastSeq: this.lastSeq,
      buffered: this.buffer.size,
      ...this.counters,
    };
  }

  // ---------------------------------------------------------------- internals

  private sync(): void {
    this.cancelFetch();
    this.status = 'SYNCING';
    const controller = new AbortController();
    this.fetch = controller;
    this.fetchSnapshot(controller.signal).then(
      (snapshot) => {
        if (this.fetch !== controller) return; // aborted or replaced: stale
        this.fetch = null;
        this.fetchAttempt = 0;
        this.applySnapshot(snapshot);
      },
      (err: unknown) => {
        if (this.fetch !== controller) return;
        this.fetch = null;
        const retryInMs = this.retryDelay(this.fetchAttempt);
        this.fetchAttempt += 1;
        this.notify({
          kind: 'snapshot-failed',
          error: err instanceof Error ? err.message : String(err),
          retryInMs,
        });
        this.retryTimer = setTimeout(() => {
          this.retryTimer = null;
          this.sync();
        }, retryInMs);
      },
    );
  }

  private applySnapshot(snapshot: OrdersSnapshotResponse): void {
    // Replace, never merge: the snapshot IS the state up to snapshot.seq.
    this.orders.clear();
    for (const order of snapshot.orders) this.orders.set(order.id, order);
    this.lastSeq = snapshot.seq;
    this.counters.snapshots += 1;

    let dropped = 0;
    for (const seq of [...this.buffer.keys()]) {
      if (seq <= snapshot.seq) {
        this.buffer.delete(seq);
        dropped += 1;
      }
    }
    this.counters.droppedBySnapshot += dropped;
    let applied = 0;
    for (;;) {
      const next = this.buffer.get(this.lastSeq + 1);
      if (!next) break;
      this.buffer.delete(next.seq);
      this.apply(next);
      applied += 1;
    }
    this.notify({
      kind: 'snapshot',
      seq: snapshot.seq,
      orders: snapshot.orders.length,
      dropped,
      applied,
    });
    this.emitChange();

    if (this.buffer.size === 0) {
      this.status = 'LIVE';
      return;
    }
    // Held events left = a hole after the snapshot (e.g. a burned Postgres seq). Ask again.
    this.counters.gaps += 1;
    this.notify({
      kind: 'gap',
      expected: this.lastSeq + 1,
      received: Math.min(...this.buffer.keys()),
    });
    this.sync();
  }

  private apply(event: OrderStreamEvent): void {
    const order = event.payload;
    const current = this.orders.get(order.id);
    if (!current || current.version < order.version) this.orders.set(order.id, order);
    this.lastSeq = event.seq;
  }

  private hold(event: OrderStreamEvent): void {
    if (this.buffer.size >= MAX_BUFFERED) this.buffer.clear();
    this.buffer.set(event.seq, event);
  }

  private cancelFetch(): void {
    this.fetch?.abort();
    this.fetch = null;
    if (this.retryTimer !== null) clearTimeout(this.retryTimer);
    this.retryTimer = null;
  }

  private emitChange(): void {
    const orders = this.getOrders();
    for (const listener of this.changeListeners) listener(orders);
  }

  private notify(notice: OrderNotice): void {
    for (const listener of this.noticeListeners) listener(notice);
  }
}
