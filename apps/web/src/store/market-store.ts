import { create } from 'zustand';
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
  book?: OrderBookUpdate;
}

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
function patchRow(symbol: MarketSymbol, patch: MarketRow): void {
  useMarketStore.setState((s) => ({
    rows: { ...s.rows, [symbol]: { ...s.rows[symbol], ...patch } },
  }));
}

/**
 * Actions are plain functions, not methods inside the store: the transport layer calls them
 * without React, and components never need them.
 */
export const marketActions = {
  applyPrice: (quote: PriceUpdate) => patchRow(quote.symbol, { quote }),
  applyTrade: (lastTrade: TradeCreated) => patchRow(lastTrade.symbol, { lastTrade }),
  applyBook: (book: OrderBookUpdate) => patchRow(book.symbol, { book }),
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
