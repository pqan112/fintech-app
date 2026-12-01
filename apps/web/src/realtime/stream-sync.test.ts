import type { MarketSymbol, ServerEvent } from '@fintech/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import type { CommandInput } from './connection-manager';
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

function setup() {
  const sent: CommandInput[] = [];
  let nextId = 0;
  const sync = new StreamSync((command) => {
    sent.push(command);
    return `req-${++nextId}`;
  });
  const applied: ServerEvent[] = [];
  const notices: SyncNotice[] = [];
  sync.onEvent((e) => applied.push(e));
  sync.onNotice((n) => notices.push(n));
  const appliedSeqs = () => applied.filter((e) => e.stream !== 'control').map((e) => e.seq);
  return { sync, sent, applied, notices, appliedSeqs };
}

describe('StreamSync (Lesson 05)', () => {
  beforeEach(() => {
    controlSeq = 0;
  });

  it('passes an in-order stream straight through', () => {
    const { sync, sent, appliedSeqs } = setup();
    [101, 102, 103].forEach((s) => sync.handle(price(s)));
    expect(appliedSeqs()).toEqual([101, 102, 103]);
    expect(sent).toEqual([]);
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
    expect(sent).toEqual([{ type: 'RESYNC', payload: { symbol: 'BTCUSDT', fromSeq: 103 } }]);
    expect(notices).toContainEqual({
      kind: 'gap',
      symbol: 'BTCUSDT',
      expected: 103,
      received: 104,
      requestId: 'req-1',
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
    expect(sent).toHaveLength(1);
    expect(sync.getStats().streams.BTCUSDT.pending).toBe(3);
  });

  it('replay fills the hole, then held frames apply in order, duplicates skipped', () => {
    const { sync, appliedSeqs } = setup();
    [101, 102, 104, 105].forEach((s) => sync.handle(price(s)));
    // Server replays 103..105 (104, 105 are copies of what we hold), then REPLAY_COMPLETE.
    [103, 104, 105].forEach((s) => sync.handle(price(s)));
    sync.handle(
      control('REPLAY_COMPLETE', {
        requestId: 'req-1',
        symbol: 'BTCUSDT',
        fromSeq: 103,
        toSeq: 105,
      }),
    );
    sync.handle(price(106));
    expect(appliedSeqs()).toEqual([101, 102, 103, 104, 105, 106]);
    expect(sync.getStats()).toMatchObject({ gaps: 1, replays: 1 });
    expect(sync.getStats().streams.BTCUSDT).toEqual({ status: 'LIVE', lastSeq: 106, pending: 0 });
  });

  it('snapshot fallback: jumps to snapshot.seq, drops held frames it already covers', () => {
    const { sync, applied, appliedSeqs } = setup();
    [101, 150, 151].forEach((s) => sync.handle(price(s)));
    const snapshot = control('MARKET_SNAPSHOT', {
      requestId: 'req-1',
      symbol: 'BTCUSDT',
      seq: 160,
      quote: { symbol: 'BTCUSDT', price: '160.00', bid: '160.00', ask: '160.00' },
      book: null,
    });
    sync.handle(snapshot);
    sync.handle(price(161));
    expect(applied).toContain(snapshot);
    expect(appliedSeqs()).toEqual([101, 161]); // 150, 151 are older than the snapshot
    expect(sync.getStats()).toMatchObject({ snapshots: 1 });
    expect(sync.getStats().streams.BTCUSDT.status).toBe('LIVE');
  });

  it('ignores a stale snapshot (wrong requestId): it could roll the view back', () => {
    const { sync, applied } = setup();
    sync.handle(price(101));
    const stale = control('MARKET_SNAPSHOT', {
      requestId: 'req-99',
      symbol: 'BTCUSDT',
      seq: 50,
      quote: null,
      book: null,
    });
    sync.handle(stale);
    expect(applied).not.toContain(stale);
    expect(sync.getStats().streams.BTCUSDT.lastSeq).toBe(101);
  });

  it('asks again when a hole remains after the replay (a replayed frame was lost)', () => {
    const { sync, sent } = setup();
    [101, 104].forEach((s) => sync.handle(price(s)));
    sync.handle(price(102)); // 103 got lost on the way
    sync.handle(
      control('REPLAY_COMPLETE', {
        requestId: 'req-1',
        symbol: 'BTCUSDT',
        fromSeq: 102,
        toSeq: 104,
      }),
    );
    expect(sent[1]).toEqual({ type: 'RESYNC', payload: { symbol: 'BTCUSDT', fromSeq: 103 } });
    expect(sync.getStats().streams.BTCUSDT.status).toBe('RECOVERING');
  });

  it('keeps streams independent', () => {
    const { sync, sent, appliedSeqs } = setup();
    sync.handle(price(10, 'BTCUSDT'));
    sync.handle(price(500, 'ETHUSDT'));
    sync.handle(price(12, 'BTCUSDT')); // BTC gap
    sync.handle(price(501, 'ETHUSDT')); // ETH unaffected
    expect(sent).toHaveLength(1);
    expect(appliedSeqs()).toEqual([10, 500, 501]);
  });

  it('after a reconnect, the first frame reveals the hole and triggers RESYNC', () => {
    const { sync, sent } = setup();
    [101, 102].forEach((s) => sync.handle(price(s)));
    sync.connectionLost();
    sync.handle(price(140)); // first frame on the new socket
    expect(sent).toEqual([{ type: 'RESYNC', payload: { symbol: 'BTCUSDT', fromSeq: 103 } }]);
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
    sync.handle(control('UNSUBSCRIBED', { requestId: 'r', subscriptions: [] }));
    sync.handle(price(900));
    expect(sent).toEqual([]);
    expect(sync.getStats().streams.BTCUSDT.lastSeq).toBe(900);
  });

  it('passes control frames through untouched', () => {
    const { sync, applied } = setup();
    const pong = control('PONG', { requestId: 'p' });
    sync.handle(pong);
    expect(applied).toEqual([pong]);
  });
});
