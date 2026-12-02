/**
 * Lesson 11: the timeframe filter (TradingView calls it "interval"). Every timeframe is built
 * from the same 1-second base candles (see candle-series.ts), so switching is instant and
 * needs no new data from the server.
 */
export const TIMEFRAMES = ['1s', '5s', '15s', '1m', '5m'] as const;
export type Timeframe = (typeof TIMEFRAMES)[number];
export const DEFAULT_TIMEFRAME: Timeframe = '1s';

export const TIMEFRAME_MS: Record<Timeframe, number> = {
  '1s': 1_000,
  '5s': 5_000,
  '15s': 15_000,
  '1m': 60_000,
  '5m': 300_000,
};

/** Start of the bucket a time falls into: 12:00:07.400 with 5s → 12:00:05.000. */
export function bucketStart(timeMs: number, timeframe: Timeframe): number {
  const size = TIMEFRAME_MS[timeframe];
  return Math.floor(timeMs / size) * size;
}
