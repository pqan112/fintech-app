import type { OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import {
  ORDER_BOOK_DEPTH,
  SYMBOLS,
  type MarketRate,
  type MarketSymbol,
  type OrderBookLevel,
} from '@fintech/shared';
import type {
  MarketDataProvider,
  MarketEvent,
  MarketEventListener,
} from './market-data-provider.js';
import { formatTicks, randomInt } from './price-math.js';

/** The engine wakes up every TICK_MS and emits however many events the rate allows. */
export const TICK_MS = 50;
export const DEFAULT_RATE: MarketRate = 10;

interface SymbolConfig {
  /** Start mid price in ticks (2 decimals: 9_000_000 = 90000.00). */
  startTicks: number;
  priceDecimals: number;
  quantityDecimals: number;
  /** Largest trade / level size, in quantity ticks. */
  maxQuantityTicks: number;
}

const CONFIG: Record<MarketSymbol, SymbolConfig> = {
  BTCUSDT: {
    startTicks: 9_000_000,
    priceDecimals: 2,
    quantityDecimals: 4,
    maxQuantityTicks: 20_000,
  },
  ETHUSDT: { startTicks: 300_000, priceDecimals: 2, quantityDecimals: 3, maxQuantityTicks: 50_000 },
  SOLUSDT: { startTicks: 15_000, priceDecimals: 2, quantityDecimals: 2, maxQuantityTicks: 50_000 },
};

/** Per-event move of the mid price: up to ±2 basis points (0.02 %). */
const MAX_STEP_BPS = 2;
/** Half the bid/ask spread: 0.5 basis point of the mid, at least 1 tick. */
const HALF_SPREAD_BPS = 0.5;

export interface MockMarketOptions {
  /** Inject a seeded PRNG (see random.ts) for deterministic tests. */
  random?: () => number;
  /** Monotonic clock in ms. Defaults to performance.now (never jumps back, unlike Date.now). */
  now?: () => number;
  rate?: MarketRate;
}

/**
 * Simulated exchange for BTCUSDT / ETHUSDT / SOLUSDT.
 *
 *   timer (~TICK_MS) ──► budget += rate × REAL elapsed ms ──► emit floor(budget / 1000) events
 *
 * Each event: pick a symbol, then 50 % PRICE_UPDATE (random walk of the mid),
 * 30 % TRADE_CREATED (at the bid or ask), 20 % ORDER_BOOK_UPDATE (top-10 snapshot).
 *
 * It knows nothing about sockets or subscriptions: it calls listeners, full stop.
 */
export class MockMarketDataProvider implements MarketDataProvider, OnModuleInit, OnModuleDestroy {
  private readonly random: () => number;
  private readonly now: () => number;
  private lastTickAt = 0;
  private readonly midTicks = new Map<MarketSymbol, number>();
  private readonly listeners = new Set<MarketEventListener>();
  private timer: NodeJS.Timeout | undefined;
  private currentRate: MarketRate;
  /** Events owed, in thousandths of an event (rate × ms). */
  private budgetMilli = 0;
  private tradeCount = 0;

  constructor(options: MockMarketOptions = {}) {
    this.random = options.random ?? Math.random;
    this.now = options.now ?? (() => performance.now());
    this.currentRate = options.rate ?? DEFAULT_RATE;
    for (const symbol of SYMBOLS) this.midTicks.set(symbol, CONFIG[symbol].startTicks);
  }

  get rate(): MarketRate {
    return this.currentRate;
  }

  setRate(rate: MarketRate): void {
    this.currentRate = rate;
  }

  onEvent(listener: MarketEventListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  start(): void {
    if (this.timer) return; // idempotent: never two timers
    this.lastTickAt = this.now();
    this.timer = setInterval(() => this.tick(), TICK_MS);
  }

  stop(): void {
    clearInterval(this.timer);
    this.timer = undefined;
  }

  onModuleInit(): void {
    this.start();
  }

  onModuleDestroy(): void {
    this.stop();
    this.listeners.clear();
  }

  /**
   * One timer callback. Why not setInterval(1000 / rate)? At 1000 msg/s that is a 1 ms
   * timer: Node/OS timers are not that precise (Windows ~1-16 ms), so the real rate would
   * be far lower. A fixed 50 ms tick that emits a BATCH of events keeps the average rate
   * right with only ~20 timer callbacks per second.
   *
   * The budget grows by the REAL elapsed time, not by TICK_MS: on Windows a 50 ms interval
   * actually fires every ~60 ms, and a busy event loop delays it further. Assuming 50 ms
   * measured 850 msg/s at rate 1000; measuring the clock gives ~1000.
   * Capped at 1 s so a long stall (debugger, laptop sleep) does not release a burst.
   */
  private tick(): void {
    const now = this.now();
    const elapsed = Math.min(now - this.lastTickAt, 1000);
    this.lastTickAt = now;
    this.budgetMilli += this.currentRate * elapsed;
    const count = Math.floor(this.budgetMilli / 1000);
    this.budgetMilli -= count * 1000;
    for (let i = 0; i < count; i++) this.emit(this.nextEvent());
  }

  private emit(event: MarketEvent): void {
    for (const listener of this.listeners) listener(event);
  }

  /** Exposed for tests: produce one event without waiting for the timer. */
  nextEvent(): MarketEvent {
    // `?? 'BTCUSDT'` only satisfies noUncheckedIndexedAccess: the index is always in range.
    const symbol = SYMBOLS[randomInt(this.random, 0, SYMBOLS.length - 1)] ?? 'BTCUSDT';
    const roll = this.random();
    if (roll < 0.5) return this.priceUpdate(symbol);
    if (roll < 0.8) return this.trade(symbol);
    return this.orderBook(symbol);
  }

  private priceUpdate(symbol: MarketSymbol): MarketEvent {
    const cfg = CONFIG[symbol];
    const mid = this.mid(symbol);
    const maxStep = Math.max(1, Math.round((mid * MAX_STEP_BPS) / 10_000));
    // Floor at 10 % of the start price: a random walk could otherwise reach 0 or below.
    const next = Math.max(
      Math.round(cfg.startTicks / 10),
      mid + randomInt(this.random, -maxStep, maxStep),
    );
    this.midTicks.set(symbol, next);
    const { bid, ask } = this.quote(symbol);
    return {
      type: 'PRICE_UPDATE',
      payload: {
        symbol,
        price: formatTicks(next, cfg.priceDecimals),
        bid: formatTicks(bid, cfg.priceDecimals),
        ask: formatTicks(ask, cfg.priceDecimals),
      },
    };
  }

  private trade(symbol: MarketSymbol): MarketEvent {
    const cfg = CONFIG[symbol];
    const { bid, ask } = this.quote(symbol);
    // A market BUY lifts the best ask; a market SELL hits the best bid.
    const side = this.random() < 0.5 ? 'BUY' : 'SELL';
    return {
      type: 'TRADE_CREATED',
      payload: {
        tradeId: `t-${++this.tradeCount}`,
        symbol,
        price: formatTicks(side === 'BUY' ? ask : bid, cfg.priceDecimals),
        quantity: formatTicks(
          randomInt(this.random, 1, cfg.maxQuantityTicks),
          cfg.quantityDecimals,
        ),
        side,
      },
    };
  }

  private orderBook(symbol: MarketSymbol): MarketEvent {
    const cfg = CONFIG[symbol];
    const { bid, ask, halfSpread } = this.quote(symbol);
    const level = (priceTicks: number): OrderBookLevel => ({
      price: formatTicks(priceTicks, cfg.priceDecimals),
      quantity: formatTicks(randomInt(this.random, 1, cfg.maxQuantityTicks), cfg.quantityDecimals),
    });
    const bids: OrderBookLevel[] = [];
    const asks: OrderBookLevel[] = [];
    for (let i = 0; i < ORDER_BOOK_DEPTH; i++) {
      const step = i * halfSpread;
      if (bid - step > 0) bids.push(level(bid - step)); // best (highest) bid first
      asks.push(level(ask + step)); // best (lowest) ask first
    }
    return { type: 'ORDER_BOOK_UPDATE', payload: { symbol, bids, asks } };
  }

  private mid(symbol: MarketSymbol): number {
    return this.midTicks.get(symbol) ?? CONFIG[symbol].startTicks;
  }

  /** Spread is derived from the mid every time, so bid < ask always holds. */
  private quote(symbol: MarketSymbol) {
    const mid = this.mid(symbol);
    const halfSpread = Math.max(1, Math.round((mid * HALF_SPREAD_BPS) / 10_000));
    return { bid: mid - halfSpread, ask: mid + halfSpread, halfSpread };
  }
}
