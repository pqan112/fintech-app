import type { MarketSymbol, OrderBookUpdate, PriceUpdate, TradeCreated } from '@fintech/shared';
import type { Schedule } from './flush-scheduler';

/** What one flush writes to the store. Trades are oldest first (arrival order). */
export interface MarketBatch {
  quotes: PriceUpdate[];
  books: OrderBookUpdate[];
  trades: TradeCreated[];
}

export type MarketUpdate =
  | { kind: 'quote'; payload: PriceUpdate }
  | { kind: 'book'; payload: OrderBookUpdate }
  | { kind: 'trade'; payload: TradeCreated };

/**
 * What add() did, so the caller can count it:
 *  - queued:    new entry in the batch;
 *  - coalesced: replaced an older quote/book of the same symbol (the old one is never shown);
 *  - trimmed:   a trade was queued and the OLDEST queued trade of that symbol was dropped,
 *               because the UI keeps only maxTradesPerSymbol anyway.
 */
export type AddResult = 'queued' | 'coalesced' | 'trimmed';

export interface MarketBatcherOptions {
  /**
   * Queuing more trades than the UI keeps is wasted work. Lesson 09 used 20 (recentTrades).
   * Lesson 10: the trade tape keeps TAPE_LIMIT trades, and one symbol can fill it alone,
   * so the runtime passes TAPE_LIMIT.
   */
  maxTradesPerSymbol: number;
}

/**
 * Lesson 09: batching + coalescing between StreamSync and the market store.
 *
 *  - Quotes and order books are STATE: only the latest per symbol matters, so a newer one
 *    replaces the queued one (coalescing). BTC 90000, 90001, 90002 → one write of 90002.
 *  - Trades are EVENTS: each one is a real trade, so they are kept, in order (batching).
 *    Only the oldest beyond the per-symbol limit are dropped.
 *
 * The batch is bounded whatever the rate: 3 quotes, 3 books, 3 × maxTradesPerSymbol trades.
 * So a hidden tab (requestAnimationFrame paused) cannot make it grow without limit.
 *
 * Plain TypeScript: no React, no store import. The flush callback decides where batches go.
 */
export class MarketBatcher {
  private quotes = new Map<MarketSymbol, PriceUpdate>();
  private books = new Map<MarketSymbol, OrderBookUpdate>();
  /** Queued trades of all symbols, in arrival order. At most 3 × maxTradesPerSymbol. */
  private trades: TradeCreated[] = [];
  private tradesPerSymbol = new Map<MarketSymbol, number>();
  private cancelScheduled: (() => void) | null = null;

  constructor(
    private readonly apply: (batch: MarketBatch) => void,
    private schedule: Schedule | null,
    private readonly options: MarketBatcherOptions,
  ) {}

  add(update: MarketUpdate): AddResult {
    const result = this.queue(update);
    if (this.schedule === null) this.flushNow();
    else if (this.cancelScheduled === null)
      this.cancelScheduled = this.schedule(() => this.flush());
    return result;
  }

  /**
   * Writes the pending batch NOW. Needed before a REST snapshot is applied: the batch holds
   * frames OLDER than the snapshot, and flushing them later would overwrite it.
   */
  flushNow(): void {
    this.cancelScheduled?.();
    this.flush();
  }

  /** Switching mode flushes first, so nothing queued under the old mode is lost. */
  setSchedule(schedule: Schedule | null): void {
    this.flushNow();
    this.schedule = schedule;
  }

  get pending(): number {
    return this.quotes.size + this.books.size + this.trades.length;
  }

  /** Drops the pending batch: the pipeline is gone, nobody reads the store any more. */
  dispose(): void {
    this.cancelScheduled?.();
    this.cancelScheduled = null;
    this.clear();
  }

  private queue(update: MarketUpdate): AddResult {
    switch (update.kind) {
      case 'quote': {
        const had = this.quotes.has(update.payload.symbol);
        this.quotes.set(update.payload.symbol, update.payload);
        return had ? 'coalesced' : 'queued';
      }
      case 'book': {
        const had = this.books.has(update.payload.symbol);
        this.books.set(update.payload.symbol, update.payload);
        return had ? 'coalesced' : 'queued';
      }
      case 'trade': {
        const { symbol } = update.payload;
        this.trades.push(update.payload);
        const count = (this.tradesPerSymbol.get(symbol) ?? 0) + 1;
        if (count <= this.options.maxTradesPerSymbol) {
          this.tradesPerSymbol.set(symbol, count);
          return 'queued';
        }
        // Drop the oldest queued trade of this symbol. Only reached when the batch is full
        // (hidden tab for minutes). The oldest of a symbol is near the front, so findIndex is
        // short; splice moves at most 3 × maxTradesPerSymbol pointers.
        this.trades.splice(
          this.trades.findIndex((t) => t.symbol === symbol),
          1,
        );
        return 'trimmed';
      }
    }
  }

  private flush(): void {
    this.cancelScheduled = null;
    if (this.pending === 0) return;
    const batch: MarketBatch = {
      quotes: [...this.quotes.values()],
      books: [...this.books.values()],
      trades: this.trades,
    };
    this.clear();
    this.apply(batch);
  }

  private clear(): void {
    this.quotes = new Map();
    this.books = new Map();
    this.trades = [];
    this.tradesPerSymbol = new Map();
  }
}
