import { Module } from '@nestjs/common';
import { MARKET_DATA_PROVIDER } from './market-data-provider.js';
import { MockMarketDataProvider } from './mock-market-data-provider.js';

/**
 * Market data, with no knowledge of WebSocket. Swapping mock for a real feed means
 * changing useFactory here; nothing in realtime/ changes.
 *
 * useFactory instead of useClass: the constructor takes an options object (seeded PRNG
 * for tests), which Nest's DI could not resolve on its own. Nest still calls
 * onModuleInit / onModuleDestroy on the instance, so the timer starts and stops with the app.
 */
@Module({
  providers: [{ provide: MARKET_DATA_PROVIDER, useFactory: () => new MockMarketDataProvider() }],
  exports: [MARKET_DATA_PROVIDER],
})
export class MarketModule {}
