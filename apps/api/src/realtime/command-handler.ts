import { Inject, Injectable } from '@nestjs/common';
import { assertNever, type ClientCommand, type CommandReply } from '@fintech/shared';
import { MARKET_DATA_PROVIDER, type MarketDataProvider } from '../market/market-data-provider.js';
import type { ClientConnection } from './client-connection.js';
import { ConnectionRegistry } from './connection-registry.js';
import { MarketEventPublisher } from './market-event-publisher.js';

/**
 * Business side of the protocol: what each (already validated) command does, and what it
 * ANSWERS. The return value becomes the ack's data (see RealtimeGateway).
 *
 * Socket.IO migration: commands used to answer with a separate event that copied the
 * requestId (SUBSCRIBED, ECHO, PONG, REPLAY_COMPLETE...). Now they just return a value.
 * No sockets, no JSON here, so it can be tested without a network.
 */
@Injectable()
export class CommandHandler {
  constructor(
    @Inject(MARKET_DATA_PROVIDER) private readonly provider: MarketDataProvider,
    private readonly registry: ConnectionRegistry,
    private readonly publisher: MarketEventPublisher,
  ) {}

  handle(
    connection: ClientConnection,
    command: ClientCommand,
  ): CommandReply<ClientCommand['type']> {
    switch (command.type) {
      case 'SUBSCRIBE':
        connection.join(command.payload.symbols);
        return { subscriptions: connection.subscriptions };
      case 'UNSUBSCRIBE':
        connection.leave(command.payload.symbols);
        return { subscriptions: connection.subscriptions };
      case 'ECHO':
        return { text: command.payload.text };
      case 'SET_RATE':
        this.provider.setRate(command.payload.rate);
        // The rate is GLOBAL (one engine), so every client learns about it, the sender too.
        for (const other of this.registry.all()) {
          other.send('SIMULATOR_STATUS', { rate: this.provider.rate });
        }
        return { rate: this.provider.rate };
      case 'PING':
        // Only for the RTT shown in the debug panel. Liveness is Engine.IO's heartbeat.
        return { serverTime: new Date().toISOString() };
      case 'DEBUG_DROP_CONNECTION':
        // After the ack has been written: closing first would lose the answer.
        setImmediate(() => connection.dropTransport());
        return {};
      case 'RESYNC':
        // Lesson 05: replays the frames now, answers 'replayed' or 'unavailable'.
        return this.publisher.resync(connection, command.payload.symbol, command.payload.fromSeq);
      default:
        // Adding a command to the shared map without handling it here is a compile error.
        return assertNever(command);
    }
  }
}
