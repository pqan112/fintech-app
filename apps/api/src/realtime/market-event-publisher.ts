import { Inject, Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import {
  MARKET_DATA_PROVIDER,
  type MarketDataProvider,
  type MarketEvent,
} from '../market/market-data-provider.js';
import { ConnectionRegistry } from './connection-registry.js';

/**
 * The bridge: provider events in, frames to SUBSCRIBED connections out.
 *
 *   MarketDataProvider ──event──► publisher ──► registry.subscribersOf(symbol) ──► send()
 *
 * Neither side knows the other: the provider does not know sockets exist, the gateway
 * does not know where prices come from.
 */
@Injectable()
export class MarketEventPublisher implements OnModuleInit, OnModuleDestroy {
  private unsubscribe: (() => void) | undefined;

  constructor(
    @Inject(MARKET_DATA_PROVIDER) private readonly provider: MarketDataProvider,
    private readonly registry: ConnectionRegistry,
  ) {}

  onModuleInit(): void {
    this.unsubscribe = this.provider.onEvent((event) => this.publish(event));
  }

  onModuleDestroy(): void {
    this.unsubscribe?.();
  }

  publish(event: MarketEvent): void {
    for (const connection of this.registry.subscribersOf(event.payload.symbol)) {
      connection.send(event.type, event.payload);
    }
  }
}
