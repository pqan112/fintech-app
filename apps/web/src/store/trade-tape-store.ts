import { create } from 'zustand';
import type { TradeCreated } from '@fintech/shared';

/** Lesson 10: enough rows that rendering them all is visibly slow. */
export const TAPE_LIMIT = 10_000;

export interface TradeTapeState {
  /** Newest first, all symbols, at most TAPE_LIMIT. */
  trades: readonly TradeCreated[];
}

const INITIAL: TradeTapeState = { trades: [] };

/**
 * Lesson 10: the trade tape lives in its OWN store. Quotes and books never touch it, so the
 * tape never re-renders on a price tick, and market rows never re-render on a trade.
 */
export const useTradeTapeStore = create<TradeTapeState>()(() => INITIAL);

export const tapeActions = {
  /**
   * `trades` arrive oldest first (a MarketBatch). The new array reuses the old trade
   * OBJECTS: a trade already on screen keeps its reference, so memo(TradeRow) can skip it.
   */
  appendTrades: (trades: readonly TradeCreated[]) => {
    if (trades.length === 0) return;
    useTradeTapeStore.setState((s) => ({
      trades: [...trades].reverse().concat(s.trades).slice(0, TAPE_LIMIT),
    }));
  },
  reset: () => useTradeTapeStore.setState(INITIAL, true),
};

export const useTape = () => useTradeTapeStore((s) => s.trades);
