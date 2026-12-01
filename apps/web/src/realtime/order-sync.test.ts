import type { Order, OrderStreamEvent, OrdersSnapshotResponse } from '@fintech/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OrderSync, type OrderNotice } from './order-sync';

const at = '2026-12-01T10:00:00.000Z';

function order(id: string, version = 1, filledQuantity = '0'): Order {
  return {
    id,
    symbol: 'BTCUSDT',
    side: 'BUY',
    price: '90000',
    quantity: '1',
    filledQuantity,
    status: filledQuantity === '0' ? 'NEW' : 'PARTIALLY_FILLED',
    version,
    createdAt: `2026-12-01T10:00:0${id.length % 10}.000Z`,
    updatedAt: at,
  };
}

function updated(seq: number, o: Order): OrderStreamEvent {
  return { type: 'ORDER_UPDATED', stream: 'orders', seq, timestamp: at, payload: o };
}

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function setup() {
  const fetches: Array<{
    signal: AbortSignal;
    resolve: (s: OrdersSnapshotResponse) => void;
    reject: (e: Error) => void;
  }> = [];
  const sync = new OrderSync(
    (signal) => new Promise((resolve, reject) => fetches.push({ signal, resolve, reject })),
    { retryDelay: () => 100 },
  );
  const notices: OrderNotice[] = [];
  let latest: Order[] = [];
  sync.onNotice((n) => notices.push(n));
  sync.onChange((orders) => (latest = orders));
  return { sync, fetches, notices, orders: () => latest };
}

describe('OrderSync (Lesson 06)', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('start(): buffers events until the snapshot, then drops ≤ seq and applies > seq', async () => {
    const { sync, fetches, notices, orders } = setup();
    sync.start();
    sync.handle(updated(9, order('a', 1)));
    sync.handle(updated(10, order('a', 2, '0.5')));
    sync.handle(updated(11, order('b', 1)));
    expect(sync.getStats()).toMatchObject({ status: 'SYNCING', buffered: 3 });

    // The snapshot was read at seq 10: it already has a@v2, not b.
    fetches[0]!.resolve({ seq: 10, orders: [order('a', 2, '0.5')] });
    await flush();
    expect(orders().map((o) => [o.id, o.version])).toEqual(
      expect.arrayContaining([
        ['a', 2],
        ['b', 1],
      ]),
    );
    expect(notices).toContainEqual({
      kind: 'snapshot',
      seq: 10,
      orders: 1,
      dropped: 2,
      applied: 1,
    });
    expect(sync.getStats()).toMatchObject({ status: 'LIVE', lastSeq: 11, buffered: 0 });
  });

  it('LIVE: applies in order, ignores duplicates', async () => {
    const { sync, fetches, orders } = setup();
    sync.start();
    fetches[0]!.resolve({ seq: 5, orders: [] });
    await flush();
    sync.handle(updated(6, order('a', 1)));
    sync.handle(updated(6, order('a', 1)));
    sync.handle(updated(4, order('old', 1)));
    expect(orders().map((o) => o.id)).toEqual(['a']);
    expect(sync.getStats()).toMatchObject({ duplicates: 2, lastSeq: 6 });
  });

  it('a gap means a new snapshot (no replay for orders)', async () => {
    const { sync, fetches, notices } = setup();
    sync.start();
    fetches[0]!.resolve({ seq: 5, orders: [] });
    await flush();
    sync.handle(updated(8, order('a', 1)));
    expect(notices).toContainEqual({ kind: 'gap', expected: 6, received: 8 });
    expect(fetches).toHaveLength(2);
    expect(sync.getStats()).toMatchObject({ status: 'SYNCING', buffered: 1 });
    fetches[1]!.resolve({ seq: 8, orders: [order('a', 1)] });
    await flush();
    expect(sync.getStats()).toMatchObject({ status: 'LIVE', lastSeq: 8, buffered: 0 });
  });

  it('never replaces a row with an OLDER version', async () => {
    const { sync, fetches, orders } = setup();
    sync.start();
    fetches[0]!.resolve({ seq: 5, orders: [order('a', 3, '0.7')] });
    await flush();
    sync.handle(updated(6, order('a', 2, '0.5'))); // in seq order, but stale content
    expect(orders()[0]).toMatchObject({ version: 3, filledQuantity: '0.7' });
  });

  it('a newer start() wins: the older response is ignored', async () => {
    const { sync, fetches } = setup();
    sync.start();
    sync.start(); // e.g. a reconnect while the first request was in flight
    expect(fetches[0]!.signal.aborted).toBe(true);
    fetches[0]!.resolve({ seq: 1, orders: [] });
    await flush();
    expect(sync.getStats()).toMatchObject({ status: 'SYNCING', snapshots: 0 });
    fetches[1]!.resolve({ seq: 2, orders: [] });
    await flush();
    expect(sync.getStats()).toMatchObject({ status: 'LIVE', lastSeq: 2, snapshots: 1 });
  });

  it('retries a failed request after the backoff delay', async () => {
    vi.useFakeTimers();
    const { sync, fetches, notices } = setup();
    sync.start();
    fetches[0]!.reject(new Error('GET /api/orders failed: 500'));
    await vi.advanceTimersByTimeAsync(0);
    expect(notices).toContainEqual({
      kind: 'snapshot-failed',
      error: 'GET /api/orders failed: 500',
      retryInMs: 100,
    });
    await vi.advanceTimersByTimeAsync(100);
    expect(fetches).toHaveLength(2);
  });

  it('connectionLost aborts the request and goes IDLE', () => {
    const { sync, fetches } = setup();
    sync.start();
    sync.connectionLost();
    expect(fetches[0]!.signal.aborted).toBe(true);
    expect(sync.getStats().status).toBe('IDLE');
  });
});
