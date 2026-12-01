import { DecimalStringSchema, ORDER_BOOK_DEPTH, SYMBOLS } from '@fintech/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MarketEvent } from './market-data-provider.js';
import { MockMarketDataProvider, TICK_MS } from './mock-market-data-provider.js';
import { seededRandom } from './random.js';

const isDecimal = (value: string) => DecimalStringSchema.safeParse(value).success;

describe('MockMarketDataProvider', () => {
  let provider: MockMarketDataProvider;
  let events: MarketEvent[];

  beforeEach(() => {
    vi.useFakeTimers();
    provider = new MockMarketDataProvider({ random: seededRandom(42), rate: 10 });
    events = [];
    provider.onEvent((e) => events.push(e));
  });

  afterEach(() => {
    provider.stop();
    vi.useRealTimers();
  });

  it.each([1, 10, 100, 500, 1000] as const)('emits exactly %i events per second', (rate) => {
    provider.setRate(rate);
    provider.start();
    vi.advanceTimersByTime(1000);
    expect(events).toHaveLength(rate);
  });

  it('batches: at 1000 msg/s each 50 ms timer tick emits 50 events', () => {
    provider.setRate(1000);
    provider.start();
    vi.advanceTimersByTime(TICK_MS);
    expect(events).toHaveLength(50);
  });

  it('applies a new rate from the next tick on', () => {
    provider.start();
    vi.advanceTimersByTime(1000);
    expect(events).toHaveLength(10);
    provider.setRate(500);
    vi.advanceTimersByTime(1000);
    expect(events).toHaveLength(10 + 500);
  });

  it('counts real elapsed time, so a late timer does not lower the rate', () => {
    // Simulate an OS whose 50 ms timer really fires every 62.5 ms: the clock moves
    // 62.5 ms per callback while fake timers fire the callback "every 50 ms".
    let clock = 0;
    const late = new MockMarketDataProvider({
      random: seededRandom(1),
      rate: 1000,
      now: () => clock,
    });
    let count = 0;
    late.onEvent(() => count++);
    late.start();
    for (let i = 0; i < 16; i++) {
      clock += 62.5; // 16 × 62.5 ms = 1 s of real time, only 16 callbacks
      vi.advanceTimersByTime(TICK_MS);
    }
    late.stop();
    expect(count).toBe(1000); // a fixed "+50 ms per tick" would give 800
  });

  it('caps a long stall at 1 s instead of releasing a huge burst', () => {
    let clock = 0;
    const stalled = new MockMarketDataProvider({
      random: seededRandom(1),
      rate: 100,
      now: () => clock,
    });
    let count = 0;
    stalled.onEvent(() => count++);
    stalled.start();
    clock += 60_000; // laptop slept for a minute
    vi.advanceTimersByTime(TICK_MS);
    stalled.stop();
    expect(count).toBe(100);
  });

  it('stop() clears the timer: no event afterwards', () => {
    provider.start();
    provider.stop();
    vi.advanceTimersByTime(5000);
    expect(events).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('start() twice does not create a second timer', () => {
    provider.start();
    provider.start();
    expect(vi.getTimerCount()).toBe(1);
  });

  it('unsubscribed listeners receive nothing', () => {
    const late: MarketEvent[] = [];
    const off = provider.onEvent((e) => late.push(e));
    off();
    provider.start();
    vi.advanceTimersByTime(1000);
    expect(late).toEqual([]);
    expect(events).toHaveLength(10);
  });

  it('is deterministic for a given seed', () => {
    const a = new MockMarketDataProvider({ random: seededRandom(7) });
    const b = new MockMarketDataProvider({ random: seededRandom(7) });
    const take = (p: MockMarketDataProvider) => Array.from({ length: 50 }, () => p.nextEvent());
    expect(take(a)).toEqual(take(b));
  });

  it('produces valid market data over many events', () => {
    const symbols = new Set<string>();
    const types = new Set<string>();
    for (let i = 0; i < 5000; i++) {
      const event = provider.nextEvent();
      symbols.add(event.payload.symbol);
      types.add(event.type);
      switch (event.type) {
        case 'PRICE_UPDATE': {
          const { price, bid, ask } = event.payload;
          expect([price, bid, ask].every(isDecimal)).toBe(true);
          expect(Number(bid)).toBeLessThan(Number(ask));
          expect(Number(bid)).toBeLessThan(Number(price));
          expect(Number(price)).toBeLessThan(Number(ask));
          break;
        }
        case 'TRADE_CREATED':
          expect(isDecimal(event.payload.price)).toBe(true);
          expect(isDecimal(event.payload.quantity)).toBe(true);
          expect(Number(event.payload.quantity)).toBeGreaterThan(0);
          break;
        case 'ORDER_BOOK_UPDATE': {
          const { bids, asks } = event.payload;
          expect(bids).toHaveLength(ORDER_BOOK_DEPTH);
          expect(asks).toHaveLength(ORDER_BOOK_DEPTH);
          const bidPrices = bids.map((l) => Number(l.price));
          const askPrices = asks.map((l) => Number(l.price));
          // Best first: bids strictly descending, asks strictly ascending, book not crossed.
          expect(bidPrices).toEqual([...bidPrices].sort((x, y) => y - x));
          expect(askPrices).toEqual([...askPrices].sort((x, y) => x - y));
          expect(new Set(bidPrices).size).toBe(ORDER_BOOK_DEPTH);
          expect(bidPrices[0]).toBeLessThan(askPrices[0] ?? 0);
          break;
        }
      }
    }
    expect([...symbols].sort()).toEqual([...SYMBOLS].sort());
    expect([...types].sort()).toEqual(['ORDER_BOOK_UPDATE', 'PRICE_UPDATE', 'TRADE_CREATED']);
  });
});
