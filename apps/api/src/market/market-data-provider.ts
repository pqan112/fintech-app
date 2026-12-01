import type { MarketRate, OrderBookUpdate, PriceUpdate, TradeCreated } from '@fintech/shared';

/**
 * What a market data source produces. Same { type, payload } shape as the protocol events,
 * but WITHOUT seq/timestamp: those belong to the transport (ClientConnection.send), not
 * to the market. A provider never knows a socket exists.
 */
export type MarketEvent =
  | { type: 'PRICE_UPDATE'; payload: PriceUpdate }
  | { type: 'TRADE_CREATED'; payload: TradeCreated }
  | { type: 'ORDER_BOOK_UPDATE'; payload: OrderBookUpdate };

export type MarketEventListener = (event: MarketEvent) => void;

/**
 * The seam between "where market data comes from" and "who receives it".
 * MockMarketDataProvider is the primary implementation; a RealMarketDataProvider
 * (e.g. an exchange feed) could replace it later without touching the realtime layer.
 */
export interface MarketDataProvider {
  /** Current target rate, in market events per second (all symbols together). */
  readonly rate: MarketRate;
  setRate(rate: MarketRate): void;
  /** Returns an unsubscribe function, so listeners can always be cleaned up. */
  onEvent(listener: MarketEventListener): () => void;
}

/**
 * DI token. A TypeScript interface is erased at runtime, so Nest cannot use
 * MarketDataProvider itself as the injection key. Consumers write
 * `@Inject(MARKET_DATA_PROVIDER) provider: MarketDataProvider`.
 */
export const MARKET_DATA_PROVIDER = Symbol('MARKET_DATA_PROVIDER');
