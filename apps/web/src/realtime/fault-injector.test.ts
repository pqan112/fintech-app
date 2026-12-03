import type { ServerEvent } from '@fintech/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FaultInjector } from './fault-injector';

const at = '2026-12-01T10:00:00.000Z';
const price = (seq: number): ServerEvent => ({
  type: 'PRICE_UPDATE',
  stream: 'market:BTCUSDT',
  seq,
  timestamp: at,
  payload: { symbol: 'BTCUSDT', price: '1', bid: '1', ask: '1' },
});
const control = (seq: number): ServerEvent => ({
  type: 'SERVER_TIME',
  stream: 'control',
  seq,
  timestamp: at,
  payload: { serverTime: at },
});

/** Scripted randomness: each call returns the next value. */
const randoms =
  (...values: number[]) =>
  () =>
    values.shift() ?? 0.99;

describe('FaultInjector (Lesson 05 debug)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('passes everything through when off', () => {
    const out: number[] = [];
    const f = new FaultInjector(
      (e) => out.push(e.seq),
      () => 0,
    );
    [1, 2, 3].forEach((s) => f.handle(price(s)));
    expect(out).toEqual([1, 2, 3]);
  });

  it('drops market frames, never control frames', () => {
    const out: ServerEvent[] = [];
    const f = new FaultInjector(
      (e) => out.push(e),
      () => 0,
    ); // random 0 < any rate
    f.configure({ dropRate: 0.05 });
    f.handle(price(1));
    f.handle(control(1));
    expect(out.map((e) => e.type)).toEqual(['SERVER_TIME']);
    expect(f.getStats().dropped).toBe(1);
  });

  it('delay makes later frames overtake a held one (reorder)', () => {
    const out: number[] = [];
    // frame 1: held (0.0 < delayRate), waits 0.5 * 400 = 200 ms; frames 2, 3 pass (0.99)
    const f = new FaultInjector((e) => out.push(e.seq), randoms(0, 0.5, 0.99, 0.99));
    f.configure({ delayRate: 0.1, delayMaxMs: 400 });
    [1, 2, 3].forEach((s) => f.handle(price(s)));
    expect(out).toEqual([2, 3]);
    vi.advanceTimersByTime(200);
    expect(out).toEqual([2, 3, 1]);
  });

  it('dispose clears held frames', () => {
    const out: number[] = [];
    const f = new FaultInjector(
      (e) => out.push(e.seq),
      () => 0,
    );
    f.configure({ delayRate: 1, delayMaxMs: 100 });
    f.handle(price(1));
    f.dispose();
    vi.advanceTimersByTime(1000);
    expect(out).toEqual([]);
  });
});
