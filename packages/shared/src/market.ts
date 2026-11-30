/** Symbols supported by the mock market (see .claude/rules/backend.md). */
export const SYMBOLS = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT'] as const;

export type MarketSymbol = (typeof SYMBOLS)[number];
