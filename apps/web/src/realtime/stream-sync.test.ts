import type {
  MarketSnapshotResponse,
  MarketSymbol,
  ResyncReply,
  ServerEvent,
} from '@fintech/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CommandError } from './socket-client';
import { StreamSync, type SyncNotice } from './stream-sync';

const at = '2026-12-01T10:00:00.000Z';

function price(seq: number, symbol: MarketSymbol = 'BTCUSDT'): ServerEvent {
  const p = `${seq}.00`;
  return {
    type: 'PRICE_UPDATE',
    stream: `market:${symbol}`,
    seq,
    timestamp: at,
    payload: { symbol, price: p, bid: p, ask: p },
  };
}

let controlSeq = 0;
function control<T extends ServerEvent['type']>(
  type: T,
  payload: Extract<ServerEvent, { type: T }>['payload'],
): ServerEvent {
  return { type, stream: 'control', seq: ++controlSeq, timestamp: at, payload } as ServerEvent;
}

/** A RESYNC command the test answers by hand: its ack (resolve) or a failure (reject). */
interface PendingResync {
  symbol: MarketSymbol;
  fromSeq: number;
  resolve: (reply: ResyncReply) => void;
  reject: (error: Error) => void;
}

/** A REST request the test answers by hand (resolve / reject), in any order. */
interface PendingFetch {
  symbol: MarketSymbol;
  signal: AbortSignal;
  resolve: (snapshot: MarketSnapshotResponse) => void;
  reject: (error: Error) => void;
}

function snapshotOf(symbol: MarketSymbol, seq: number, epoch = 'e1'): MarketSnapshotResponse {
  const p = `${seq}.00`;
  return { epoch, symbol, seq, quote: { symbol, price: p, bid: p, ask: p }, book: null };
}

/** Lets the .then() of a resolved fetch run. */
const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function setup() {
  const resyncs: PendingResync[] = [];
  const fetches: PendingFetch[] = [];
  const sync = new StreamSync(
    (symbol, fromSeq) =>
      new Promise((resolve, reject) => resyncs.push({ symbol, fromSeq, resolve, reject })),
    (symbol, signal) =>
      new Promise((resolve, reject) => fetches.push({ symbol, signal, resolve, reject })),
    { retryDelay: () => 100 },
  );
  const applied: ServerEvent[] = [];
  const notices: SyncNotice[] = [];
  const snapshots: MarketSnapshotResponse[] = [];
  sync.onEvent((e) => applied.push(e));
  sync.onNotice((n) => notices.push(n));
  sync.onSnapshot((s) => snapshots.push(s));
  const appliedSeqs = () => applied.filter((e) => e.stream !== 'control').map((e) => e.seq);
  /** What RESYNC asked for, in order. */
  const sent = () => resyncs.map(({ symbol, fromSeq }) => ({ symbol, fromSeq }));
  return { sync, sent, resyncs, applied, notices, appliedSeqs, fetches, snapshots };
}

describe('StreamSync (Lesson 05)', () => {
  beforeEach(() => {
    controlSeq = 0;
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('passes an in-order stream straight through', () => {
    const { sync, sent, appliedSeqs } = setup();
    [101, 102, 103].forEach((s) => sync.handle(price(s)));
    expect(appliedSeqs()).toEqual([101, 102, 103]);
    expect(sent()).toEqual([]);
  });

  it('drops duplicates (idempotent apply)', () => {
    const { sync, appliedSeqs } = setup();
    [101, 102, 102, 101, 103].forEach((s) => sync.handle(price(s)));
    expect(appliedSeqs()).toEqual([101, 102, 103]);
    expect(sync.getStats().duplicates).toBe(2);
  });

  it('101, 102, 104 → GAP: holds 104, sends RESYNC from 103', () => {
    const { sync, sent, notices, appliedSeqs } = setup();
    [101, 102, 104].forEach((s) => sync.handle(price(s)));
    expect(appliedSeqs()).toEqual([101, 102]);
    expect(sent()).toEqual([{ symbol: 'BTCUSDT', fromSeq: 103 }]);
    expect(notices).toContainEqual({
      kind: 'gap',
      symbol: 'BTCUSDT',
      expected: 103,
      received: 104,
    });
    expect(sync.getStats().streams.BTCUSDT).toEqual({
      status: 'RECOVERING',
      lastSeq: 102,
      pending: 1,
    });
  });

  it('asks only once while recovering, and holds later live frames', () => {
    const { sync, sent } = setup();
    [101, 104, 105, 106].forEach((s) => sync.handle(price(s)));
    expect(sent()).toHaveLength(1);
    expect(sync.getStats().streams.BTCUSDT.pending).toBe(3);
  });

  it('replay fills the hole, then held frames apply in order, duplicates skipped', async () => {
    const { sync, resyncs, appliedSeqs } = setup();
    [101, 102, 104, 105].forEach((s) => sync.handle(price(s)));
    // Server replays 103..105 (104, 105 are copies of what we hold), then acks 'replayed'.
    [103, 104, 105].forEach((s) => sync.handle(price(s)));
    resyncs[0]!.resolve({ status: 'replayed', symbol: 'BTCUSDT', fromSeq: 103, toSeq: 105 });
    await flush();
    sync.handle(price(106));
    expect(appliedSeqs()).toEqual([101, 102, 103, 104, 105, 106]);
    expect(sync.getStats()).toMatchObject({ gaps: 1, replays: 1 });
    expect(sync.getStats().streams.BTCUSDT).toEqual({ status: 'LIVE', lastSeq: 106, pending: 0 });
  });

  it('asks again when a hole remains after the replay (a replayed frame was lost)', async () => {
    const { sync, sent, resyncs } = setup();
    [101, 104].forEach((s) => sync.handle(price(s)));
    sync.handle(price(102)); // 103 got lost on the way
    resyncs[0]!.resolve({ status: 'replayed', symbol: 'BTCUSDT', fromSeq: 102, toSeq: 104 });
    await flush();
    expect(sent()[1]).toEqual({ symbol: 'BTCUSDT', fromSeq: 103 });
    expect(sync.getStats().streams.BTCUSDT.status).toBe('RECOVERING');
  });

  it('keeps streams independent', () => {
    const { sync, sent, appliedSeqs } = setup();
    sync.handle(price(10, 'BTCUSDT'));
    sync.handle(price(500, 'ETHUSDT'));
    sync.handle(price(12, 'BTCUSDT')); // BTC gap
    sync.handle(price(501, 'ETHUSDT')); // ETH unaffected
    expect(sent()).toHaveLength(1);
    expect(appliedSeqs()).toEqual([10, 500, 501]);
  });

  it('after a reconnect, the first frame reveals the hole and triggers RESYNC', () => {
    const { sync, sent } = setup();
    [101, 102].forEach((s) => sync.handle(price(s)));
    sync.connectionLost();
    sync.handle(price(140)); // first frame on the new socket
    expect(sent()).toEqual([{ symbol: 'BTCUSDT', fromSeq: 103 }]);
  });

  it('connectionLost drops held frames and the request in flight', () => {
    const { sync } = setup();
    [101, 104].forEach((s) => sync.handle(price(s)));
    sync.connectionLost();
    expect(sync.getStats().streams.BTCUSDT).toEqual({ status: 'LIVE', lastSeq: 101, pending: 0 });
  });

  it('resets every stream when WELCOME carries a new epoch (server restarted)', () => {
    const { sync, notices, appliedSeqs } = setup();
    sync.handle(control('WELCOME', { clientId: 'a', serverTime: at, epoch: 'e1' }));
    sync.handle(price(5000));
    sync.handle(control('WELCOME', { clientId: 'b', serverTime: at, epoch: 'e2' }));
    sync.handle(price(1)); // would be a "duplicate" without the reset
    expect(appliedSeqs()).toEqual([5000, 1]);
    expect(notices).toContainEqual({ kind: 'epoch-changed' });
  });

  it('forgets a stream once unsubscribed (no history wanted)', () => {
    const { sync, sent } = setup();
    sync.handle(price(100));
    sync.subscribed([]);
    sync.handle(price(900));
    expect(sent()).toEqual([]);
    expect(sync.getStats().streams.BTCUSDT.lastSeq).toBe(900);
  });

  it('passes control frames through untouched', () => {
    const { sync, applied } = setup();
    const time = control('SERVER_TIME', { serverTime: at });
    sync.handle(time);
    expect(applied).toEqual([time]);
  });
});

describe('StreamSync: REST snapshot + WS incremental (Lesson 06)', () => {
  beforeEach(() => {
    controlSeq = 0;
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const welcome = (epoch = 'e1') => control('WELCOME', { clientId: 'c', serverTime: at, epoch });
  /** The SocketClient calls this from the SUBSCRIBE ack. */
  const subscribe = (sync: StreamSync, ...symbols: MarketSymbol[]) => sync.subscribed(symbols);

  it('subscribed to an unknown stream: SYNCING, holds frames, fetches the snapshot', () => {
    const { sync, fetches, appliedSeqs } = setup();
    sync.handle(welcome());
    subscribe(sync, 'BTCUSDT');
    [101, 102, 103].forEach((s) => sync.handle(price(s)));
    expect(fetches.map((f) => f.symbol)).toEqual(['BTCUSDT']);
    expect(appliedSeqs()).toEqual([]); // nothing applied before the snapshot
    expect(sync.getStats().streams.BTCUSDT).toEqual({
      status: 'SYNCING',
      lastSeq: null,
      pending: 3,
    });
  });

  it('snapshot at 102: drops held 101, 102 (already inside), applies 103, then LIVE', async () => {
    const { sync, fetches, snapshots, notices, appliedSeqs } = setup();
    sync.handle(welcome());
    subscribe(sync, 'BTCUSDT');
    [101, 102, 103].forEach((s) => sync.handle(price(s)));
    fetches[0]!.resolve(snapshotOf('BTCUSDT', 102));
    await flush();
    expect(snapshots.map((s) => s.seq)).toEqual([102]);
    expect(appliedSeqs()).toEqual([103]);
    expect(notices).toContainEqual({
      kind: 'snapshot',
      symbol: 'BTCUSDT',
      seq: 102,
      reason: 'initial',
      dropped: 2,
      applied: 1,
    });
    sync.handle(price(104));
    expect(appliedSeqs()).toEqual([103, 104]);
    expect(sync.getStats()).toMatchObject({ snapshots: 1, droppedBySnapshot: 2 });
    expect(sync.getStats().streams.BTCUSDT.status).toBe('LIVE');
  });

  it('a hole between snapshot and held frames is replayed with RESYNC', async () => {
    const { sync, fetches, sent } = setup();
    sync.handle(welcome());
    subscribe(sync, 'BTCUSDT');
    [102, 103].forEach((s) => sync.handle(price(s)));
    fetches[0]!.resolve(snapshotOf('BTCUSDT', 100)); // 101 is nowhere
    await flush();
    expect(sent()).toEqual([{ symbol: 'BTCUSDT', fromSeq: 101 }]);
    expect(sync.getStats().streams.BTCUSDT.status).toBe('RECOVERING');
  });

  it("RESYNC answered 'unavailable' → fetches the snapshot, held frames survive the wait", async () => {
    const { sync, resyncs, fetches, appliedSeqs } = setup();
    sync.handle(welcome());
    sync.handle(price(101)); // stream known already (no subscribe in this test)
    sync.handle(price(150)); // gap → RESYNC
    resyncs[0]!.resolve({ status: 'unavailable', symbol: 'BTCUSDT', oldestSeq: 140, lastSeq: 150 });
    await flush();
    expect(fetches).toHaveLength(1);
    expect(sync.getStats().streams.BTCUSDT.status).toBe('SYNCING');
    sync.handle(price(151));
    sync.handle(price(152));
    fetches[0]!.resolve(snapshotOf('BTCUSDT', 151));
    await flush();
    expect(appliedSeqs()).toEqual([101, 152]); // 150, 151 are inside the snapshot
    expect(sync.getStats().streams.BTCUSDT).toEqual({ status: 'LIVE', lastSeq: 152, pending: 0 });
  });

  it('ignores the answer to a RESYNC sent on a socket that is gone (stale)', async () => {
    const { sync, resyncs, fetches } = setup();
    [101, 104].forEach((s) => sync.handle(price(s)));
    sync.connectionLost();
    resyncs[0]!.resolve({ status: 'unavailable', symbol: 'BTCUSDT', oldestSeq: 1, lastSeq: 9 });
    await flush();
    expect(fetches).toEqual([]);
  });

  it('RESYNC timeout → no endless RECOVERING: falls back to the REST snapshot', async () => {
    const { sync, resyncs, fetches, notices } = setup();
    [101, 104].forEach((s) => sync.handle(price(s)));
    resyncs[0]!.reject(new CommandError('TIMEOUT', 'RESYNC: no ack within 5000 ms'));
    await flush();
    expect(fetches.map((f) => f.symbol)).toEqual(['BTCUSDT']);
    expect(notices.some((n) => n.kind === 'resync-failed')).toBe(true);
    expect(sync.getStats().streams.BTCUSDT.status).toBe('SYNCING');
  });

  it('RESYNC refused because offline → waits for the reconnect, no snapshot', async () => {
    const { sync, resyncs, fetches } = setup();
    [101, 104].forEach((s) => sync.handle(price(s)));
    resyncs[0]!.reject(new CommandError('OFFLINE', 'RESYNC: not connected'));
    await flush();
    expect(fetches).toEqual([]);
  });

  it('never applies a response that arrives after the stream was forgotten', async () => {
    const { sync, fetches, snapshots } = setup();
    sync.handle(welcome());
    subscribe(sync, 'BTCUSDT');
    sync.subscribed([]);
    expect(fetches[0]!.signal.aborted).toBe(true);
    fetches[0]!.resolve(snapshotOf('BTCUSDT', 500)); // late answer to an old request
    await flush();
    expect(snapshots).toEqual([]);
  });

  it('ignores a snapshot from another server epoch', async () => {
    const { sync, fetches, snapshots, notices } = setup();
    sync.handle(welcome('e1'));
    subscribe(sync, 'BTCUSDT');
    fetches[0]!.resolve(snapshotOf('BTCUSDT', 5, 'e2'));
    await flush();
    expect(snapshots).toEqual([]);
    expect(notices).toContainEqual({
      kind: 'snapshot-ignored',
      symbol: 'BTCUSDT',
      reason: 'epoch',
    });
    expect(sync.getStats().streams.BTCUSDT.status).toBe('SYNCING');
  });

  it('retries a failed snapshot request after the backoff delay', async () => {
    vi.useFakeTimers();
    const { sync, fetches, notices } = setup();
    sync.handle(welcome());
    subscribe(sync, 'BTCUSDT');
    fetches[0]!.reject(new Error('GET failed: 503'));
    await vi.advanceTimersByTimeAsync(0);
    expect(notices).toContainEqual({
      kind: 'snapshot-failed',
      symbol: 'BTCUSDT',
      error: 'GET failed: 503',
      retryInMs: 100,
    });
    expect(fetches).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(100);
    expect(fetches).toHaveLength(2);
  });

  it('connectionLost aborts the request in flight', () => {
    const { sync, fetches } = setup();
    sync.handle(welcome());
    subscribe(sync, 'BTCUSDT');
    sync.connectionLost();
    expect(fetches[0]!.signal.aborted).toBe(true);
    expect(sync.getStats().streams.BTCUSDT.status).toBe('LIVE');
  });

  it('after a reconnect, a stream with a lastSeq is NOT re-fetched: RESYNC is cheaper', () => {
    const { sync, fetches } = setup();
    sync.handle(price(101)); // known stream
    sync.connectionLost();
    subscribe(sync, 'BTCUSDT', 'ETHUSDT');
    expect(fetches.map((f) => f.symbol)).toEqual(['ETHUSDT']); // only the unknown one
  });
});
