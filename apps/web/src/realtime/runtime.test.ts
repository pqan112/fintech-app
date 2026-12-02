import type { MarketSnapshotResponse, MarketSymbol, ServerEvent } from '@fintech/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { candleSeries } from '../chart/candle-series';
import { useConnectionStore } from '../store/connection-store';
import { useMarketStore } from '../store/market-store';
import { metrics } from '../store/metrics-store';
import { useOrdersStore } from '../store/orders-store';
import { useTradeTapeStore } from '../store/trade-tape-store';
import { realtime, startRealtime } from './runtime';
import { fakeFrames } from './testing/fake-frames';
import { Fake, FakeWebSocket, lastSocket } from './testing/fake-websocket';

const at = '2026-12-01T10:00:00.000Z';
let controlSeq = 0;
function control<T extends ServerEvent['type']>(
  type: T,
  payload: Extract<ServerEvent, { type: T }>['payload'],
): ServerEvent {
  return { type, stream: 'control', seq: ++controlSeq, timestamp: at, payload } as ServerEvent;
}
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
const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function start() {
  controlSeq = 0;
  const marketFetches: Array<(s: MarketSnapshotResponse) => void> = [];
  const frames = fakeFrames();
  const dispose = startRealtime({
    frames: frames.api,
    url: 'ws://test/ws',
    WebSocketImpl: Fake,
    fetchMarketSnapshot: () => new Promise((resolve) => marketFetches.push(resolve)),
    fetchOrdersSnapshot: () => Promise.resolve({ seq: 0, orders: [] }),
    fetchTransactionsPage: () =>
      Promise.resolve({ data: [], nextCursor: null, hasMore: false, seq: 0 }),
  });
  const socket = lastSocket();
  socket.serverAccepts();
  return { dispose, socket, marketFetches, runFrame: frames.runFrame };
}

describe('realtime runtime (Lesson 07)', () => {
  let dispose: (() => void) | null = null;
  afterEach(() => {
    dispose?.();
    dispose = null;
    FakeWebSocket.instances = [];
  });

  it('frames go to the stores, not to React state', async () => {
    const t = start();
    dispose = t.dispose;
    expect(useConnectionStore.getState().connection.state).toBe('CONNECTED');

    t.socket.serverSends(control('WELCOME', { clientId: 'c-1', serverTime: at, epoch: 'e1' }));
    t.socket.serverSends(control('SUBSCRIBED', { requestId: 'r1', subscriptions: ['BTCUSDT'] }));
    expect(useConnectionStore.getState()).toMatchObject({
      clientId: 'c-1',
      subscriptions: ['BTCUSDT'],
      lastControlSeq: 2,
    });

    // Lesson 06: REST snapshot first, then frames with seq > snapshot.seq.
    t.marketFetches[0]!({
      epoch: 'e1',
      symbol: 'BTCUSDT',
      seq: 10,
      quote: { symbol: 'BTCUSDT', price: '10.00', bid: '10.00', ask: '10.00' },
      book: null,
    });
    await flush();
    t.socket.serverSends(price(11));
    t.runFrame(); // Lesson 09: market frames reach the store at the next animation frame
    expect(useMarketStore.getState().rows.BTCUSDT?.quote?.price).toBe('11.00');
    expect(useMarketStore.getState().rows.ETHUSDT).toBeUndefined();
  });

  async function liveFromSnapshot(t: ReturnType<typeof start>, seq: number) {
    t.socket.serverSends(control('WELCOME', { clientId: 'c', serverTime: at, epoch: 'e1' }));
    t.socket.serverSends(control('SUBSCRIBED', { requestId: 'r1', subscriptions: ['BTCUSDT'] }));
    const p = `${seq}.00`;
    t.marketFetches.at(-1)!({
      epoch: 'e1',
      symbol: 'BTCUSDT',
      seq,
      quote: { symbol: 'BTCUSDT', price: p, bid: p, ask: p },
      book: null,
    });
    await flush();
    t.runFrame();
  }

  it('Lesson 09: many frames, one store write per animation frame (coalesced)', async () => {
    const t = start();
    dispose = t.dispose;
    await liveFromSnapshot(t, 10);
    let writes = 0;
    const off = useMarketStore.subscribe(() => writes++);
    for (let seq = 11; seq <= 60; seq++) t.socket.serverSends(price(seq));
    expect(writes).toBe(0);
    t.runFrame();
    off();
    expect(writes).toBe(1);
    expect(useMarketStore.getState().rows.BTCUSDT?.quote?.price).toBe('60.00');
    metrics.rollSecond();
    metrics.publish(null);
    expect(metrics.store.getSnapshot().totals).toMatchObject({ coalesced: 49 });
  });

  it('Lesson 09: a REST snapshot is never overwritten by an older pending batch', async () => {
    const t = start();
    dispose = t.dispose;
    await liveFromSnapshot(t, 10);
    t.socket.serverSends(price(11)); // pending in the batch, no frame yet
    t.socket.serverSends(price(13)); // gap: 12 missing → RESYNC
    const resync = t.socket.commands().find((c) => c.type === 'RESYNC');
    expect(resync).toBeDefined();
    t.socket.serverSends(
      control('REPLAY_UNAVAILABLE', {
        requestId: resync!.requestId,
        symbol: 'BTCUSDT',
        oldestSeq: 15,
        lastSeq: 20,
      }),
    );
    t.marketFetches.at(-1)!({
      epoch: 'e1',
      symbol: 'BTCUSDT',
      seq: 20,
      quote: { symbol: 'BTCUSDT', price: '20.00', bid: '20.00', ask: '20.00' },
      book: null,
    });
    await flush();
    t.runFrame(); // without flushNow() before the snapshot, this frame would write 11.00
    expect(useMarketStore.getState().rows.BTCUSDT?.quote?.price).toBe('20.00');
  });

  it('Lesson 09: setFlushMode("immediate") writes every frame again', async () => {
    const t = start();
    dispose = t.dispose;
    await liveFromSnapshot(t, 10);
    realtime.setFlushMode('immediate');
    expect(useConnectionStore.getState().flushMode).toBe('immediate');
    let writes = 0;
    const off = useMarketStore.subscribe(() => writes++);
    t.socket.serverSends(price(11));
    t.socket.serverSends(price(12));
    off();
    expect(writes).toBe(2);
  });

  it('Lesson 10: trades reach the tape at flush; a price tick never notifies the tape', async () => {
    const t = start();
    dispose = t.dispose;
    await liveFromSnapshot(t, 10);
    let tapeNotifications = 0;
    const off = useTradeTapeStore.subscribe(() => tapeNotifications++);
    t.socket.serverSends(price(11));
    t.runFrame();
    expect(tapeNotifications).toBe(0);
    t.socket.serverSends({
      type: 'TRADE_CREATED',
      stream: 'market:BTCUSDT',
      seq: 12,
      timestamp: at,
      payload: { tradeId: 'x1', symbol: 'BTCUSDT', price: '12.00', quantity: '1', side: 'SELL' },
    });
    t.runFrame();
    off();
    expect(tapeNotifications).toBe(1);
    expect(useTradeTapeStore.getState().trades[0]?.tradeId).toBe('x1');
  });

  it('Lesson 11: every trade reaches the candle series at once, bucketed by server time', async () => {
    const t = start();
    dispose = t.dispose;
    await liveFromSnapshot(t, 10);
    const trade = (seq: number, p: string, q: string, timestamp: string): ServerEvent => ({
      type: 'TRADE_CREATED',
      stream: 'market:BTCUSDT',
      seq,
      timestamp,
      payload: { tradeId: `t${seq}`, symbol: 'BTCUSDT', price: p, quantity: q, side: 'BUY' },
    });
    t.socket.serverSends(trade(11, '100.00', '1', '2026-12-01T10:00:05.100Z'));
    t.socket.serverSends(trade(12, '103.50', '2', '2026-12-01T10:00:05.900Z'));
    // No animation frame ran: the series is not batched (high/low/volume need every trade).
    expect(candleSeries.candles('BTCUSDT', '1s')).toEqual([
      {
        time: Date.parse('2026-12-01T10:00:05.000Z'),
        open: 100,
        high: 103.5,
        low: 100,
        close: 103.5,
        volume: 3,
        trades: 2,
      },
    ]);
  });

  it('a market tick does not touch the orders store', async () => {
    const t = start();
    dispose = t.dispose;
    t.socket.serverSends(control('WELCOME', { clientId: 'c', serverTime: at, epoch: 'e1' }));
    await flush(); // orders snapshot applied
    const orders = useOrdersStore.getState().orders;
    t.socket.serverSends(price(1));
    t.socket.serverSends(price(2));
    expect(useOrdersStore.getState().orders).toBe(orders);
  });

  it('counts frames and rejected frames in the metrics store, published on a clock', () => {
    const t = start();
    dispose = t.dispose;
    t.socket.serverSends(control('SERVER_TIME', { serverTime: at }));
    t.socket.serverSends('{ not json');
    // Not published yet: React has not been told anything.
    expect(metrics.store.getSnapshot().received).toBe(0);
    metrics.publish(null);
    expect(metrics.store.getSnapshot()).toMatchObject({ received: 1, invalid: 1 });
    expect(useConnectionStore.getState().log[0]?.text).toContain('rejected server frame');
  });

  it('commands go through the running manager', () => {
    const t = start();
    dispose = t.dispose;
    realtime.sendEcho('hi');
    expect(t.socket.commands().at(-1)).toMatchObject({ type: 'ECHO', payload: { text: 'hi' } });
    realtime.toggleFault('drop');
    expect(useConnectionStore.getState().faults).toEqual({ drop: true, delay: false });
  });

  it('dispose() closes the socket and a second start() replaces the first (StrictMode)', () => {
    const first = start();
    const second = start(); // StrictMode: start → dispose → start; here start → start
    dispose = second.dispose;
    expect(first.socket.closedWith).not.toBeNull();
    expect(second.socket.closedWith).toBeNull();

    second.dispose();
    dispose = null;
    expect(second.socket.closedWith).not.toBeNull();
    expect(useConnectionStore.getState().connection.state).toBe('DISCONNECTED');
    // Commands after dispose are ignored, not thrown.
    expect(() => realtime.sendEcho('late')).not.toThrow();
  });
});
