import type { ServerEvent } from '@fintech/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { candleSeries } from '../chart/candle-series';
import { useConnectionStore } from '../store/connection-store';
import { useMarketStore } from '../store/market-store';
import { metrics } from '../store/metrics-store';
import { realtime, startRealtime } from './runtime';
import { fakeFrames } from './testing/fake-frames';
import { eventually, sleep, startFakeIoServer } from './testing/fake-io-server';
import { scriptedMarket } from './testing/scripted-market';
import { seededRandom } from './testing/seeded-random';

/**
 * Lesson 15: CONVERGENCE tests. The question a trading UI must answer is not "did every
 * frame arrive?" (on a real network, some will not) but:
 *
 *   after the network misbehaved, does the client show EXACTLY what the server has?
 *
 * The whole client pipeline runs for real, over a real Socket.IO connection:
 *
 *   scriptedMarket (server truth) ─► fake Socket.IO server ─► SocketClient
 *     ─► FaultInjector (drop / delay, seeded dice) ─► StreamSync (gap → RESYNC) ─► stores
 *
 * The test checks the END STATE, not the path. Which frames get dropped is fixed by the seed,
 * but socket timing is real, so the order of recoveries may differ between runs. The final
 * state must not.
 */
const SYMBOL = 'BTCUSDT';
const HISTORY = 5; // frames that happened before the client subscribed

const servers: Array<Awaited<ReturnType<typeof startFakeIoServer>>> = [];
let dispose: (() => void) | null = null;

afterEach(async () => {
  dispose?.();
  dispose = null;
  for (const server of servers.splice(0)) await server.close();
});

async function start(options: { seed: number; faultRandom: () => number }) {
  const server = await startFakeIoServer();
  servers.push(server);
  const market = scriptedMarket(SYMBOL, seededRandom(options.seed));
  for (let i = 0; i < HISTORY; i++) market.next();

  // The server side of RESYNC, like the gateway: replayed frames first, the ack last.
  server.reply('RESYNC', ({ symbol, fromSeq }) => {
    for (const frame of market.replayFrom(fromSeq)) server.send(frame);
    return { ok: true, data: { status: 'replayed', symbol, fromSeq, toSeq: market.lastSeq() } };
  });

  const frames = fakeFrames();
  dispose = startRealtime({
    url: server.url,
    socketOptions: { transports: ['websocket'], reconnection: false },
    frames: frames.api,
    fetchMarketSnapshot: () => Promise.resolve(market.snapshot()),
    fetchOrdersSnapshot: () => Promise.resolve({ seq: 0, orders: [] }),
    fetchTransactionsPage: () =>
      Promise.resolve({ data: [], nextCursor: null, hasMore: false, seq: 0 }),
    faultRandom: options.faultRandom,
  });
  await eventually(() => expect(useConnectionStore.getState().connection.state).toBe('CONNECTED'));

  const welcome: ServerEvent = {
    type: 'WELCOME',
    stream: 'control',
    seq: 1,
    timestamp: '2026-12-01T10:00:00.000Z',
    payload: { clientId: 'c-1', serverTime: '2026-12-01T10:00:00.000Z', epoch: 'e1' },
  };
  server.send(welcome);
  realtime.toggleSubscription(SYMBOL, true);

  /** What the client shows. runFrame() = the browser painted (Lesson 09 batching). */
  const shown = () => {
    frames.runFrame();
    return useMarketStore.getState().rows[SYMBOL]?.quote;
  };
  const tradesCounted = () =>
    candleSeries.candles(SYMBOL, '1s').reduce((sum, candle) => sum + candle.trades, 0);

  // Lesson 06 start: REST snapshot (seq HISTORY), then live frames.
  await eventually(() => expect(shown()).toEqual(market.quote()));
  return { server, market, shown, tradesCounted };
}

describe('Lesson 15: convergence under a bad network', () => {
  it('drop + delay: afterwards the client equals the server, every trade counted once', async () => {
    const t = await start({ seed: 42, faultRandom: seededRandom(7) });

    realtime.toggleFault('drop'); // 5% of market frames vanish
    realtime.toggleFault('delay'); // 10% arrive up to 500 ms late (reordered, then duplicate)
    for (let i = 1; i <= 400; i++) {
      t.server.send(t.market.next());
      if (i % 50 === 0) await sleep(5); // let replies and replays interleave with live frames
    }
    realtime.toggleFault('drop');
    realtime.toggleFault('delay');
    // A hole at the very END is invisible until a later frame shows it (see the next test).
    t.server.send(t.market.next());

    await eventually(() => {
      expect(t.shown()).toEqual(t.market.quote());
      expect(t.tradesCounted()).toBe(t.market.tradesAfter(HISTORY));
    }, 3000);

    // Negative proof: frames still delayed (≤ 500 ms) arrive now as duplicates. They must be
    // ignored, not counted twice. A fixed wait is right here: we prove something does NOT happen.
    await sleep(600);
    expect(t.shown()).toEqual(t.market.quote());
    expect(t.tradesCounted()).toBe(t.market.tradesAfter(HISTORY));

    // The storm really happened, and replay (not a new snapshot) repaired it.
    await eventually(() => {
      const { faults, sync } = metrics.store.getSnapshot();
      expect(faults.dropped).toBeGreaterThan(0);
      expect(faults.delayed).toBeGreaterThan(0);
      expect(sync?.gaps).toBeGreaterThan(0);
      expect(sync?.duplicates).toBeGreaterThan(0);
      expect(sync?.replays).toBeGreaterThan(0);
      expect(sync?.snapshots).toBe(1); // only the initial one
    });
  });

  it('tail loss: the LAST frame dropped stays unnoticed until the next frame reveals the gap', async () => {
    // Dice always 0 → with Drop on, every market frame is dropped.
    const t = await start({ seed: 1, faultRandom: () => 0 });
    const before = t.shown();

    realtime.toggleFault('drop');
    t.server.send(t.market.nextPrice());
    await sleep(100); // negative proof: nothing will repair it on its own
    expect(t.shown()).toEqual(before); // stale, and the client has no way to know
    expect(t.shown()).not.toEqual(t.market.quote());

    realtime.toggleFault('drop');
    t.server.send(t.market.nextPrice()); // seq N+2 arrives: "expected N+1" → GAP → RESYNC
    await eventually(() => expect(t.shown()).toEqual(t.market.quote()));
  });
});
