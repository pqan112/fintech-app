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
import { eventually, sleep, startFakeIoServer } from './testing/fake-io-server';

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
/** Frames travel over a real localhost socket: give them a moment to arrive. */
const delivered = () => sleep(30);

const servers: Array<Awaited<ReturnType<typeof startFakeIoServer>>> = [];

/** A real Socket.IO server (test-controlled) + the app's real runtime connected to it. */
async function start() {
  controlSeq = 0;
  const server = await startFakeIoServer();
  servers.push(server);
  const marketFetches: Array<(s: MarketSnapshotResponse) => void> = [];
  const frames = fakeFrames();
  const dispose = startRealtime({
    frames: frames.api,
    url: server.url,
    socketOptions: { transports: ['websocket'], reconnection: false },
    fetchMarketSnapshot: () => new Promise((resolve) => marketFetches.push(resolve)),
    fetchOrdersSnapshot: () => Promise.resolve({ seq: 0, orders: [] }),
    fetchTransactionsPage: () =>
      Promise.resolve({ data: [], nextCursor: null, hasMore: false, seq: 0 }),
  });
  await eventually(() => expect(useConnectionStore.getState().connection.state).toBe('CONNECTED'));
  /** Pushes frames from the server and waits until they arrived. */
  const send = async (...events: unknown[]) => {
    for (const event of events) server.send(event);
    await delivered();
  };
  return { dispose, server, send, marketFetches, runFrame: frames.runFrame };
}

describe('realtime runtime (Lesson 07, over Socket.IO)', () => {
  let dispose: (() => void) | null = null;
  afterEach(async () => {
    dispose?.();
    dispose = null;
    for (const server of servers.splice(0)) await server.close();
  });

  it('frames go to the stores, not to React state', async () => {
    const t = await start();
    dispose = t.dispose;

    await t.send(control('WELCOME', { clientId: 'c-1', serverTime: at, epoch: 'e1' }));
    realtime.toggleSubscription('BTCUSDT', true);
    await eventually(() => expect(t.marketFetches).toHaveLength(1));
    expect(useConnectionStore.getState()).toMatchObject({
      clientId: 'c-1',
      subscriptions: ['BTCUSDT'],
      lastControlSeq: 1,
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
    await t.send(price(11));
    t.runFrame(); // Lesson 09: market frames reach the store at the next animation frame
    expect(useMarketStore.getState().rows.BTCUSDT?.quote?.price).toBe('11.00');
    expect(useMarketStore.getState().rows.ETHUSDT).toBeUndefined();
  });

  async function liveFromSnapshot(t: Awaited<ReturnType<typeof start>>, seq: number) {
    await t.send(control('WELCOME', { clientId: 'c', serverTime: at, epoch: 'e1' }));
    realtime.toggleSubscription('BTCUSDT', true);
    await eventually(() => expect(t.marketFetches.length).toBeGreaterThan(0));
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
    const t = await start();
    dispose = t.dispose;
    await liveFromSnapshot(t, 10);
    let writes = 0;
    const off = useMarketStore.subscribe(() => writes++);
    for (let seq = 11; seq <= 60; seq++) t.server.send(price(seq));
    await delivered();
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
    const t = await start();
    dispose = t.dispose;
    await liveFromSnapshot(t, 10);
    // The RESYNC ack will say the frames are gone: the client must fetch a snapshot.
    t.server.reply('RESYNC', () => ({
      ok: true,
      data: { status: 'unavailable', symbol: 'BTCUSDT', oldestSeq: 15, lastSeq: 20 },
    }));
    // 11: pending in the batch, no frame yet. 13: gap, 12 missing → RESYNC.
    await t.send(price(11), price(13));
    expect(t.server.commands.find((c) => c.type === 'RESYNC')?.payload).toEqual({
      symbol: 'BTCUSDT',
      fromSeq: 12,
    });
    await eventually(() => expect(t.marketFetches).toHaveLength(2));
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
    const t = await start();
    dispose = t.dispose;
    await liveFromSnapshot(t, 10);
    realtime.setFlushMode('immediate');
    expect(useConnectionStore.getState().flushMode).toBe('immediate');
    let writes = 0;
    const off = useMarketStore.subscribe(() => writes++);
    await t.send(price(11), price(12));
    off();
    expect(writes).toBe(2);
  });

  it('Lesson 10: trades reach the tape at flush; a price tick never notifies the tape', async () => {
    const t = await start();
    dispose = t.dispose;
    await liveFromSnapshot(t, 10);
    let tapeNotifications = 0;
    const off = useTradeTapeStore.subscribe(() => tapeNotifications++);
    await t.send(price(11));
    t.runFrame();
    expect(tapeNotifications).toBe(0);
    await t.send({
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
    const t = await start();
    dispose = t.dispose;
    await liveFromSnapshot(t, 10);
    const trade = (seq: number, p: string, q: string, timestamp: string): ServerEvent => ({
      type: 'TRADE_CREATED',
      stream: 'market:BTCUSDT',
      seq,
      timestamp,
      payload: { tradeId: `t${seq}`, symbol: 'BTCUSDT', price: p, quantity: q, side: 'BUY' },
    });
    await t.send(
      trade(11, '100.00', '1', '2026-12-01T10:00:05.100Z'),
      trade(12, '103.50', '2', '2026-12-01T10:00:05.900Z'),
    );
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
    const t = await start();
    dispose = t.dispose;
    await t.send(control('WELCOME', { clientId: 'c', serverTime: at, epoch: 'e1' }));
    await flush(); // orders snapshot applied
    const orders = useOrdersStore.getState().orders;
    await t.send(price(1), price(2));
    expect(useOrdersStore.getState().orders).toBe(orders);
  });

  it('counts frames and rejected frames in the metrics store, published on a clock', async () => {
    const t = await start();
    dispose = t.dispose;
    metrics.publish(null); // whatever the connection itself produced so far
    const before = metrics.store.getSnapshot().received;
    await t.send(control('SERVER_TIME', { serverTime: at }), '{ not an envelope');
    // Not published yet: React has not been told anything.
    expect(metrics.store.getSnapshot().received).toBe(before);
    metrics.publish(null);
    expect(metrics.store.getSnapshot()).toMatchObject({ received: before + 1, invalid: 1 });
    expect(useConnectionStore.getState().log[0]?.text).toContain('rejected server frame');
  });

  it('commands go through the running client, and the ack is logged', async () => {
    const t = await start();
    dispose = t.dispose;
    realtime.sendEcho('hi');
    await eventually(() =>
      expect(t.server.commands.at(-1)).toEqual({ type: 'ECHO', payload: { text: 'hi' } }),
    );
    await eventually(() =>
      expect(useConnectionStore.getState().log[0]?.text).toBe('ack ECHO {"text":"hi"}'),
    );
    realtime.toggleFault('drop');
    expect(useConnectionStore.getState().faults).toEqual({ drop: true, delay: false });
  });

  it('dispose() closes the socket and a second start() replaces the first (StrictMode)', async () => {
    const first = await start();
    const second = await start(); // StrictMode: start → dispose → start; here start → start
    dispose = second.dispose;
    await eventually(() => expect(first.server.connected).toBe(false));
    expect(second.server.connected).toBe(true);

    second.dispose();
    dispose = null;
    await eventually(() => expect(second.server.connected).toBe(false));
    expect(useConnectionStore.getState().connection.state).toBe('DISCONNECTED');
    // Commands after dispose are ignored, not thrown.
    expect(() => realtime.sendEcho('late')).not.toThrow();
  });
});
