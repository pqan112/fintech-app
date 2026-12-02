import type { MarketSnapshotResponse, MarketSymbol, ServerEvent } from '@fintech/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { useConnectionStore } from '../store/connection-store';
import { useMarketStore } from '../store/market-store';
import { metrics } from '../store/metrics-store';
import { useOrdersStore } from '../store/orders-store';
import { realtime, startRealtime } from './runtime';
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
  const dispose = startRealtime({
    url: 'ws://test/ws',
    WebSocketImpl: Fake,
    fetchMarketSnapshot: () => new Promise((resolve) => marketFetches.push(resolve)),
    fetchOrdersSnapshot: () => Promise.resolve({ seq: 0, orders: [] }),
  });
  const socket = lastSocket();
  socket.serverAccepts();
  return { dispose, socket, marketFetches };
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
    expect(useMarketStore.getState().rows.BTCUSDT?.quote?.price).toBe('11.00');
    expect(useMarketStore.getState().rows.ETHUSDT).toBeUndefined();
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
