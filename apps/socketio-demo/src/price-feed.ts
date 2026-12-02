import { SYMBOLS, type DemoSymbol, type PriceTick } from './protocol.ts';

const START: Record<DemoSymbol, number> = { BTCUSDT: 9_000_000, ETHUSDT: 300_000, SOLUSDT: 15_000 };

/**
 * Tiny random walk in integer cents (no float drift), one tick per symbol per interval.
 * Deliberately much simpler than the main app's MockMarketDataProvider: this demo is about
 * the transport, not the market.
 */
export function startPriceFeed(
  ticksPerSecond: number,
  onTick: (tick: PriceTick) => void,
): () => void {
  const cents = { ...START };
  const counters: Record<DemoSymbol, number> = { BTCUSDT: 0, ETHUSDT: 0, SOLUSDT: 0 };
  const timer = setInterval(() => {
    for (const symbol of SYMBOLS) {
      cents[symbol] += Math.round((Math.random() - 0.5) * 20);
      counters[symbol] += 1;
      const c = cents[symbol];
      onTick({
        symbol,
        price: `${Math.floor(c / 100)}.${String(c % 100).padStart(2, '0')}`,
        n: counters[symbol],
      });
    }
  }, 1000 / ticksPerSecond);
  return () => clearInterval(timer);
}
