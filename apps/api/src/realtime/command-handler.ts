import { Inject, Injectable } from '@nestjs/common';
import { SYMBOLS, assertNever, type ClientCommand } from '@fintech/shared';
import { MARKET_DATA_PROVIDER, type MarketDataProvider } from '../market/market-data-provider.js';
import type { ClientConnection } from './client-connection.js';
import { ConnectionRegistry } from './connection-registry.js';
import { MarketEventPublisher } from './market-event-publisher.js';

/**
 * Business side of the protocol: what each (already validated) command does.
 * No sockets, no JSON here, so it can be tested without a network.
 */
@Injectable()
export class CommandHandler {
  constructor(
    @Inject(MARKET_DATA_PROVIDER) private readonly provider: MarketDataProvider,
    private readonly registry: ConnectionRegistry,
    private readonly publisher: MarketEventPublisher,
  ) {}

  handle(connection: ClientConnection, command: ClientCommand): void {
    switch (command.type) {
      case 'SUBSCRIBE':
        for (const symbol of command.payload.symbols) connection.subscriptions.add(symbol);
        connection.send('SUBSCRIBED', {
          requestId: command.requestId,
          subscriptions: subscriptionsOf(connection),
        });
        return;
      case 'UNSUBSCRIBE':
        for (const symbol of command.payload.symbols) connection.subscriptions.delete(symbol);
        connection.send('UNSUBSCRIBED', {
          requestId: command.requestId,
          subscriptions: subscriptionsOf(connection),
        });
        return;
      case 'ECHO':
        connection.send('ECHO', { requestId: command.requestId, text: command.payload.text });
        return;
      case 'SET_RATE':
        this.provider.setRate(command.payload.rate);
        // The rate is GLOBAL (one engine), so every client learns about it. Only the
        // sender's copy carries its requestId: that copy is the reply to its command.
        for (const other of this.registry.all()) {
          other.send('SIMULATOR_STATUS', {
            rate: this.provider.rate,
            ...(other === connection ? { requestId: command.requestId } : {}),
          });
        }
        return;
      case 'PING':
        // App-level heartbeat (Lesson 04). The requestId lets the client match it and measure RTT.
        connection.send('PONG', { requestId: command.requestId });
        return;
      case 'DEBUG_DROP_CONNECTION':
        // Debug only: no reply, no close frame. The client must notice and reconnect by itself.
        connection.terminate();
        return;
      case 'RESYNC':
        // Lesson 05: replay from the buffer if possible. Lesson 06: otherwise REPLAY_UNAVAILABLE.
        this.publisher.resync(
          connection,
          command.payload.symbol,
          command.payload.fromSeq,
          command.requestId,
        );
        return;
      default:
        // Adding a command to the shared union without handling it here is a compile error.
        assertNever(command);
    }
  }
}

/** Stable order (SYMBOLS order), so the reply does not depend on Set insertion order. */
function subscriptionsOf(connection: ClientConnection) {
  return SYMBOLS.filter((symbol) => connection.subscriptions.has(symbol));
}
