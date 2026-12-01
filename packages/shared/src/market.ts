/** Symbols supported by the mock market (see .claude/rules/backend.md). */
export const SYMBOLS = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT'] as const;

export type MarketSymbol = (typeof SYMBOLS)[number];

/**
 * Simulator rates the debug panel may pick, in market events generated per second
 * (all symbols together). A fixed list, not any number: the server never has to guess
 * what "rate: 1e9" means, and the UI can render a button per value.
 */
export const MARKET_RATES = [1, 10, 100, 500, 1000] as const;

export type MarketRate = (typeof MARKET_RATES)[number];

/** Price levels per side in an ORDER_BOOK_UPDATE. */
export const ORDER_BOOK_DEPTH = 10;
