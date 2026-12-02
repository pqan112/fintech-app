import type { Transaction, TransactionsPage, TransactionStreamEvent } from '@fintech/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { tx } from './testing/transactions';
import {
  TransactionSync,
  type PageRequest,
  type TransactionNotice,
  type TransactionView,
} from './transaction-sync';

function created(seq: number, t: Transaction): TransactionStreamEvent {
  return {
    type: 'TRANSACTION_CREATED',
    stream: 'transactions',
    seq,
    timestamp: t.createdAt,
    payload: t,
  };
}

function page(
  data: Transaction[],
  seq: number,
  nextCursor: string | null = null,
): TransactionsPage {
  return { data, nextCursor, hasMore: nextCursor !== null, seq };
}

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const ids = (rows: readonly Transaction[]) => rows.map((t) => t.id);

function setup() {
  const fetches: Array<{
    request: PageRequest;
    signal: AbortSignal;
    resolve: (p: TransactionsPage) => void;
    reject: (e: Error) => void;
  }> = [];
  const sync = new TransactionSync(
    (request, signal) =>
      new Promise((resolve, reject) => fetches.push({ request, signal, resolve, reject })),
    { pageSize: 3, retryDelay: () => 100 },
  );
  const notices: TransactionNotice[] = [];
  let view: TransactionView = sync.getView();
  sync.onNotice((n) => notices.push(n));
  sync.onChange((v) => (view = v));
  return { sync, fetches, notices, view: () => view };
}

/** start() + answer the head request with rows f, e, d (seq 6), cursor "c1". */
async function loadedSync() {
  const t = setup();
  t.sync.start();
  t.fetches[0]!.resolve(page([tx('f', 60), tx('e', 50), tx('d', 40)], 6, 'c1'));
  await flush();
  return t;
}

describe('TransactionSync (Lesson 12)', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('start(): newest page first, then LIVE', async () => {
    const { sync, fetches, view } = await loadedSync();
    expect(fetches[0]!.request).toEqual({ cursor: null, mode: 'cursor', limit: 3 });
    expect(ids(view().rows)).toEqual(['f', 'e', 'd']);
    expect(view()).toMatchObject({ hasMore: true, loaded: true });
    expect(sync.getStats()).toMatchObject({ status: 'LIVE', lastSeq: 6, pages: 1 });
  });

  it('loadMore(): sends the cursor and appends the older page', async () => {
    const { sync, fetches, view } = await loadedSync();
    expect(sync.loadMore()).toBe(true);
    expect(view().loadingMore).toBe(true);
    expect(fetches[1]!.request.cursor).toBe('c1');
    fetches[1]!.resolve(page([tx('c', 30), tx('b', 20), tx('a', 10)], 6, null));
    await flush();
    expect(ids(view().rows)).toEqual(['f', 'e', 'd', 'c', 'b', 'a']);
    expect(view()).toMatchObject({ hasMore: false, loadingMore: false });
    expect(sync.loadMore()).toBe(false); // end of history: no request
    expect(fetches).toHaveLength(2);
  });

  it('loadMore() twice while in flight: ONE request (same cursor would load the same page)', async () => {
    const { sync, fetches } = await loadedSync();
    expect(sync.loadMore()).toBe(true);
    expect(sync.loadMore()).toBe(false);
    expect(fetches).toHaveLength(2);
  });

  it('loadMore() before the first page is a no-op (no cursor yet)', () => {
    const { sync, fetches } = setup();
    sync.start();
    expect(sync.loadMore()).toBe(false);
    expect(fetches).toHaveLength(1);
  });

  it('live event merges at the top; a later page containing it shows it once', async () => {
    const { sync, fetches, view } = await loadedSync();
    sync.handle(created(7, tx('g', 70)));
    expect(ids(view().rows)).toEqual(['g', 'f', 'e', 'd']);
    // Head refetch (e.g. reconnect) returns g again: merged, not duplicated.
    sync.start();
    fetches[1]!.resolve(page([tx('g', 70), tx('f', 60), tx('e', 50)], 7, 'other'));
    await flush();
    expect(ids(view().rows)).toEqual(['g', 'f', 'e', 'd']);
    expect(sync.getStats()).toMatchObject({ live: 1, duplicates: 3 });
  });

  it('events during the head request are held, ≤ page.seq dropped, > page.seq applied', async () => {
    const { sync, fetches, view } = setup();
    sync.start();
    sync.handle(created(6, tx('f', 60)));
    sync.handle(created(7, tx('g', 70)));
    expect(sync.getStats()).toMatchObject({ status: 'SYNCING', buffered: 2 });
    fetches[0]!.resolve(page([tx('f', 60), tx('e', 50), tx('d', 40)], 6, 'c1'));
    await flush();
    expect(ids(view().rows)).toEqual(['g', 'f', 'e', 'd']);
    expect(sync.getStats()).toMatchObject({ status: 'LIVE', lastSeq: 7, buffered: 0 });
  });

  it('seq gap → refetch the head page and MERGE (older pages are kept)', async () => {
    const { sync, fetches, notices, view } = await loadedSync();
    sync.loadMore();
    fetches[1]!.resolve(page([tx('c', 30)], 6, 'c2'));
    await flush();
    sync.handle(created(9, tx('i', 90))); // 7 and 8 were lost
    expect(notices).toContainEqual({ kind: 'gap', expected: 7, received: 9 });
    expect(fetches[2]!.request.cursor).toBeNull();
    fetches[2]!.resolve(page([tx('h', 80), tx('g', 70), tx('f', 60)], 8, 'x'));
    await flush();
    expect(ids(view().rows)).toEqual(['i', 'h', 'g', 'f', 'e', 'd', 'c']);
    expect(sync.getStats()).toMatchObject({ status: 'LIVE', lastSeq: 9, gaps: 1 });
    // Our deeper cursor is kept, not the head page's.
    sync.loadMore();
    expect(fetches[3]!.request.cursor).toBe('c2');
  });

  it('HOLE: head page does not reach our newest row → list reset to the head page', async () => {
    const { sync, fetches, notices, view } = await loadedSync();
    sync.connectionLost();
    sync.start(); // offline a long time: many fills happened
    fetches[1]!.resolve(page([tx('z', 99), tx('y', 98), tx('x', 97)], 50, 'cz'));
    await flush();
    expect(ids(view().rows)).toEqual(['z', 'y', 'x']);
    expect(notices.at(-1)).toMatchObject({ kind: 'head', reset: true });
    expect(sync.getStats().resets).toBe(1);
    sync.loadMore();
    expect(fetches[2]!.request.cursor).toBe('cz');
  });

  it('an older page from before a reset is ignored', async () => {
    const { sync, fetches, view } = await loadedSync();
    sync.loadMore();
    sync.setMode('offset'); // resets the list, aborts the in-flight page
    expect(fetches[1]!.signal.aborted).toBe(true);
    fetches[1]!.resolve(page([tx('c', 30)], 6, null));
    await flush();
    expect(view().rows).toEqual([]);
    expect(fetches[2]!.request).toEqual({ cursor: null, mode: 'offset', limit: 3 });
  });

  it('old seq is ignored', async () => {
    const { sync, view } = await loadedSync();
    sync.handle(created(5, tx('old', 5)));
    expect(ids(view().rows)).toEqual(['f', 'e', 'd']);
  });

  it('page error: stops infinite scroll until retry()', async () => {
    const { sync, fetches, view } = await loadedSync();
    sync.loadMore();
    fetches[1]!.reject(new Error('GET failed: 500'));
    await flush();
    expect(view().error).toBe('GET failed: 500');
    sync.retry();
    expect(fetches[2]!.request.cursor).toBe('c1');
    expect(view().error).toBeNull();
  });

  it('head error: retried with backoff', async () => {
    vi.useFakeTimers();
    const { sync, fetches, notices } = setup();
    sync.start();
    fetches[0]!.reject(new Error('down'));
    await vi.advanceTimersByTimeAsync(0);
    expect(notices.at(-1)).toMatchObject({ kind: 'fetch-failed', what: 'head', retryInMs: 100 });
    await vi.advanceTimersByTimeAsync(100);
    expect(fetches).toHaveLength(2);
    sync.dispose();
  });
});
