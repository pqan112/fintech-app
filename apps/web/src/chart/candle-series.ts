import type { MarketSymbol } from '@fintech/shared';
import { bucketStart, TIMEFRAME_MS, type Timeframe } from './timeframes';

/**
 * One candle. Numbers, not decimal strings: these values only become pixel positions.
 * No money is computed from them (no balance, no PnL), so float rounding at the 15th digit
 * cannot hurt anybody. The protocol and the stores keep the exact strings.
 */
export interface Candle {
  /** Bucket start, ms since epoch. */
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  trades: number;
}

/** 1 hour of 1-second candles per symbol. The 5m view then shows at most 12 candles. */
export const MAX_BASE_CANDLES = 3_600;

interface SymbolSeries {
  base: Candle[];
  /** Resampled views, rebuilt only when the base changed (cache key = version). */
  cache: Map<Timeframe, { version: number; candles: readonly Candle[] }>;
}

/**
 * Lesson 11: the chart's data. Deliberately NOT a Zustand store:
 *  - nobody subscribes. The rAF loop polls version once per frame and redraws when it moved.
 *  - it is mutated in place. One trade = O(1) work, no new array, no garbage for the GC,
 *    at 1000 trades/s.
 *
 * The version number replaces the "new reference" signal that immutable stores use.
 */
export class CandleSeries {
  private readonly series = new Map<MarketSymbol, SymbolSeries>();
  private versions = new Map<MarketSymbol, number>();

  constructor(private readonly maxBase = MAX_BASE_CANDLES) {}

  /** Bumps on every change of that symbol. The render loop compares it with the last drawn one. */
  version(symbol: MarketSymbol): number {
    return this.versions.get(symbol) ?? 0;
  }

  /**
   * One trade into its 1-second candle. Trades arrive in seq order, so almost always into the
   * last candle or a new one at the end. Returns false when the trade is older than the
   * oldest candle kept (dropped).
   */
  addTrade(symbol: MarketSymbol, price: number, quantity: number, timeMs: number): boolean {
    if (!Number.isFinite(price) || !Number.isFinite(quantity) || !Number.isFinite(timeMs)) {
      return false;
    }
    const s = this.get(symbol);
    const time = bucketStart(timeMs, '1s');
    const last = s.base.at(-1);

    if (!last || time > last.time) {
      s.base.push({
        time,
        open: price,
        high: price,
        low: price,
        close: price,
        volume: quantity,
        trades: 1,
      });
      // Ring-like cap: drop the oldest. shift() on 3600 items is cheap at 1 new candle/s.
      if (s.base.length > this.maxBase) s.base.shift();
    } else {
      // Same second as the last candle, or (rare, clock skew) an older one: search backwards.
      const candle = findFromEnd(s.base, time);
      if (!candle) return false;
      // close = the newest trade's price only when it lands in the newest candle; an old,
      // late trade must not rewrite the close of a finished candle.
      if (candle === last) candle.close = price;
      candle.high = Math.max(candle.high, price);
      candle.low = Math.min(candle.low, price);
      candle.volume += quantity;
      candle.trades += 1;
    }
    this.versions.set(symbol, this.version(symbol) + 1);
    return true;
  }

  /**
   * Candles of one timeframe, oldest first. 1s returns the base array itself (read-only).
   * Other timeframes merge consecutive base candles (resampling) and cache the result until
   * the next trade, so 60 draws per second do not resample 60 times.
   */
  candles(symbol: MarketSymbol, timeframe: Timeframe): readonly Candle[] {
    const s = this.series.get(symbol);
    if (!s) return [];
    if (timeframe === '1s') return s.base;
    const version = this.version(symbol);
    const hit = s.cache.get(timeframe);
    if (hit && hit.version === version) return hit.candles;
    const candles = resample(s.base, timeframe);
    s.cache.set(timeframe, { version, candles });
    return candles;
  }

  reset(): void {
    this.series.clear();
    this.versions = new Map();
  }

  private get(symbol: MarketSymbol): SymbolSeries {
    let s = this.series.get(symbol);
    if (!s) {
      s = { base: [], cache: new Map() };
      this.series.set(symbol, s);
    }
    return s;
  }
}

function findFromEnd(candles: Candle[], time: number): Candle | undefined {
  for (let i = candles.length - 1; i >= 0; i--) {
    const c = candles[i];
    if (!c) continue;
    if (c.time === time) return c;
    if (c.time < time) return undefined; // that second had no trade and is already in the past
  }
  return undefined;
}

/** Merges base candles into bigger buckets: O = first open, C = last close, H/L = max/min, V = sum. */
export function resample(base: readonly Candle[], timeframe: Timeframe): Candle[] {
  const out: Candle[] = [];
  const size = TIMEFRAME_MS[timeframe];
  for (const c of base) {
    const time = Math.floor(c.time / size) * size;
    const cur = out.at(-1);
    if (cur && cur.time === time) {
      cur.high = Math.max(cur.high, c.high);
      cur.low = Math.min(cur.low, c.low);
      cur.close = c.close;
      cur.volume += c.volume;
      cur.trades += c.trades;
    } else {
      out.push({ ...c, time });
    }
  }
  return out;
}

/** The app's one series. Reset by startRealtime(), fed by runtime.ts on TRADE_CREATED. */
export const candleSeries = new CandleSeries();
