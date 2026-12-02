import { describe, expect, it } from 'vitest';
import { CandleSeries, resample } from './candle-series';

const T0 = Date.parse('2026-12-02T10:00:00.000Z');

describe('CandleSeries (Lesson 11)', () => {
  it('builds one OHLCV candle per second from trades', () => {
    const s = new CandleSeries();
    s.addTrade('BTCUSDT', 100, 1, T0 + 100);
    s.addTrade('BTCUSDT', 105, 2, T0 + 400);
    s.addTrade('BTCUSDT', 98, 1, T0 + 700);
    s.addTrade('BTCUSDT', 101, 0.5, T0 + 900);
    s.addTrade('BTCUSDT', 102, 1, T0 + 1_200); // next second
    expect(s.candles('BTCUSDT', '1s')).toEqual([
      { time: T0, open: 100, high: 105, low: 98, close: 101, volume: 4.5, trades: 4 },
      { time: T0 + 1_000, open: 102, high: 102, low: 102, close: 102, volume: 1, trades: 1 },
    ]);
  });

  it('bumps the version on every change, per symbol', () => {
    const s = new CandleSeries();
    expect(s.version('BTCUSDT')).toBe(0);
    s.addTrade('BTCUSDT', 100, 1, T0);
    s.addTrade('BTCUSDT', 101, 1, T0 + 10);
    expect(s.version('BTCUSDT')).toBe(2);
    expect(s.version('ETHUSDT')).toBe(0);
  });

  it('a late trade updates its own candle but never the close of a finished one', () => {
    const s = new CandleSeries();
    s.addTrade('BTCUSDT', 100, 1, T0);
    s.addTrade('BTCUSDT', 110, 1, T0 + 1_000);
    s.addTrade('BTCUSDT', 90, 1, T0 + 500); // late, belongs to the first second
    const [first, second] = s.candles('BTCUSDT', '1s');
    expect(first).toMatchObject({ close: 100, low: 90, volume: 2, trades: 2 });
    expect(second).toMatchObject({ close: 110 });
  });

  it('drops a trade older than every candle kept, and ignores NaN input', () => {
    const s = new CandleSeries(2);
    s.addTrade('BTCUSDT', 1, 1, T0);
    s.addTrade('BTCUSDT', 2, 1, T0 + 1_000);
    s.addTrade('BTCUSDT', 3, 1, T0 + 2_000); // evicts T0
    expect(s.candles('BTCUSDT', '1s').map((c) => c.time)).toEqual([T0 + 1_000, T0 + 2_000]);
    expect(s.addTrade('BTCUSDT', 9, 1, T0 + 10)).toBe(false);
    expect(s.addTrade('BTCUSDT', Number('abc'), 1, T0 + 2_000)).toBe(false);
    expect(s.version('BTCUSDT')).toBe(3);
  });

  it('resamples 1s candles into bigger timeframes', () => {
    const base = [
      { time: T0, open: 10, high: 12, low: 9, close: 11, volume: 1, trades: 1 },
      { time: T0 + 1_000, open: 11, high: 15, low: 11, close: 14, volume: 2, trades: 3 },
      { time: T0 + 5_000, open: 14, high: 14, low: 8, close: 9, volume: 1, trades: 1 },
    ];
    expect(resample(base, '5s')).toEqual([
      { time: T0, open: 10, high: 15, low: 9, close: 14, volume: 3, trades: 4 },
      { time: T0 + 5_000, open: 14, high: 14, low: 8, close: 9, volume: 1, trades: 1 },
    ]);
    // The input is not mutated (the base candles stay correct for the 1s view).
    expect(base[0]).toMatchObject({ high: 12, close: 11 });
  });

  it('caches a resampled view until the next trade', () => {
    const s = new CandleSeries();
    s.addTrade('BTCUSDT', 100, 1, T0);
    const a = s.candles('BTCUSDT', '1m');
    expect(s.candles('BTCUSDT', '1m')).toBe(a);
    s.addTrade('BTCUSDT', 101, 1, T0 + 10);
    const b = s.candles('BTCUSDT', '1m');
    expect(b).not.toBe(a);
    expect(b[0]).toMatchObject({ close: 101, trades: 2 });
  });
});
