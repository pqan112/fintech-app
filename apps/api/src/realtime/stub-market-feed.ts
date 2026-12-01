import { Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { SYMBOLS, type MarketSymbol } from '@fintech/shared';
import { ConnectionRegistry } from './connection-registry.js';

export const STUB_FEED_INTERVAL_MS = 1000;

const START_PRICES: Record<MarketSymbol, number> = {
  BTCUSDT: 90000,
  ETHUSDT: 3000,
  SOLUSDT: 150,
};

/**
 * TEMPORARY (Lesson 02 only). Just enough market data to see typed PRICE_UPDATE and
 * TRADE_CREATED events flow to subscribed clients. Lesson 03 replaces it with a
 * MarketDataProvider + MockMarketDataProvider (order book, configurable rate).
 *
 * Float math is acceptable for a throwaway random walk: the PROTOCOL still carries
 * decimal strings (toFixed), which is what the shared schema enforces.
 */
@Injectable()
export class StubMarketFeed implements OnModuleInit, OnModuleDestroy {
  private timer: NodeJS.Timeout | undefined;
  private readonly prices = new Map<MarketSymbol, number>(
    Object.entries(START_PRICES) as [MarketSymbol, number][],
  );
  private tradeCount = 0;

  constructor(private readonly registry: ConnectionRegistry) {}

  onModuleInit(): void {
    this.timer = setInterval(() => this.tick(), STUB_FEED_INTERVAL_MS);
  }

  onModuleDestroy(): void {
    clearInterval(this.timer);
  }

  private tick(): void {
    for (const symbol of SYMBOLS) {
      const subscribers = this.registry.subscribersOf(symbol);
      if (subscribers.length === 0) continue;

      const previous = this.prices.get(symbol) ?? START_PRICES[symbol];
      const price = previous * (1 + (Math.random() - 0.5) * 0.001); // ±0.05 %
      this.prices.set(symbol, price);
      const halfSpread = price * 0.00001;
      const quote = {
        symbol,
        price: price.toFixed(2),
        bid: (price - halfSpread).toFixed(2),
        ask: (price + halfSpread).toFixed(2),
      };
      const trade = {
        tradeId: `t-${++this.tradeCount}`,
        symbol,
        price: quote.price,
        quantity: (Math.random() * 2).toFixed(4),
        side: Math.random() < 0.5 ? ('BUY' as const) : ('SELL' as const),
      };
      for (const connection of subscribers) {
        connection.send('PRICE_UPDATE', quote);
        connection.send('TRADE_CREATED', trade);
      }
    }
  }
}
