import { create } from 'zustand';
import type { MarketBatch } from '../realtime/market-batcher';
import type {
  MarketSnapshotResponse,
  MarketSymbol,
  OrderBookUpdate,
  PriceUpdate,
  TradeCreated,
} from '@fintech/shared';

export interface MarketRow {
  quote?: PriceUpdate;
  lastTrade?: TradeCreated;
  /** Lesson 08: newest first, at most RECENT_TRADES_LIMIT (for the trade-table widget). */
  recentTrades?: readonly TradeCreated[];
  book?: OrderBookUpdate;
}

export const RECENT_TRADES_LIMIT = 20;

export interface MarketState {
  rows: Partial<Record<MarketSymbol, MarketRow>>;
}

const INITIAL: MarketState = { rows: {} };

/**
 * Lesson 07: market data lives in a Zustand store, outside React.
 *
 * `create` returns a hook that is also a store: useMarketStore.getState() / setState() work
 * from plain TS (runtime.ts), and useMarketStore(selector) works in components.
 * Inside, the hook is useSyncExternalStore + a selector, like useExternalStore() in
 * external-store.ts.
 */
export const useMarketStore = create<MarketState>()(() => INITIAL);

/**
 * Immutable update of ONE row. The other rows keep their reference, which is what makes
 * selective subscriptions work: a component selecting rows.ETHUSDT.quote sees the same
 * object after a BTC tick, so it does not re-render.
 */
function patchRow(
  symbol: MarketSymbol,
  patch: MarketRow | ((row: MarketRow | undefined) => MarketRow),
): void {
  useMarketStore.setState((s) => {
    const row = s.rows[symbol];
    const changes = typeof patch === 'function' ? patch(row) : patch;
    return { rows: { ...s.rows, [symbol]: { ...row, ...changes } } };
  });
}

/**
 * Actions are plain functions, not methods inside the store: the transport layer calls them
 * without React, and components never need them.
 */
export const marketActions = {
  applyPrice: (quote: PriceUpdate) => patchRow(quote.symbol, { quote }),
  applyTrade: (trade: TradeCreated) =>
    patchRow(trade.symbol, (row) => ({
      lastTrade: trade,
      // New array (immutable) capped at the limit: memory stays bounded at 1000 msg/s.
      recentTrades: [trade, ...(row?.recentTrades ?? [])].slice(0, RECENT_TRADES_LIMIT),
    })),
  applyBook: (book: OrderBookUpdate) => patchRow(book.symbol, { book }),
  /**
   * Lesson 09: a whole batch in ONE setState, so subscribers are notified once per flush,
   * not once per message. Rows the batch does not touch keep their reference.
   */
  applyBatch: ({ quotes, books, trades }: MarketBatch) =>
    useMarketStore.setState((s) => {
      const rows = { ...s.rows };
      const touch = (symbol: MarketSymbol, patch: (row: MarketRow | undefined) => MarketRow) => {
        rows[symbol] = { ...rows[symbol], ...patch(rows[symbol]) };
      };
      for (const quote of quotes) touch(quote.symbol, () => ({ quote }));
      for (const book of books) touch(book.symbol, () => ({ book }));
      // Oldest first, so the newest trade ends up first in recentTrades.
      for (const trade of trades) {
        touch(trade.symbol, (row) => ({
          lastTrade: trade,
          recentTrades: [trade, ...(row?.recentTrades ?? [])].slice(0, RECENT_TRADES_LIMIT),
        }));
      }
      return { rows };
    }),
  /** Lesson 06: a REST snapshot REPLACES the quote and book it carries (no merge). */
  applySnapshot: ({ symbol, quote, book }: MarketSnapshotResponse) =>
    patchRow(symbol, { ...(quote ? { quote } : {}), ...(book ? { book } : {}) }),
  reset: () => useMarketStore.setState(INITIAL, true),
};

// Selector hooks: each returns a reference stored in the state (never a new object).
export const useQuote = (symbol: MarketSymbol) => useMarketStore((s) => s.rows[symbol]?.quote);
export const useLastTrade = (symbol: MarketSymbol) =>
  useMarketStore((s) => s.rows[symbol]?.lastTrade);
export const useBook = (symbol: MarketSymbol) => useMarketStore((s) => s.rows[symbol]?.book);
export const useRecentTrades = (symbol: MarketSymbol) =>
  useMarketStore((s) => s.rows[symbol]?.recentTrades);
