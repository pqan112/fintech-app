import { Injectable } from '@nestjs/common';
import { SYMBOLS, assertNever, type ClientCommand } from '@fintech/shared';
import type { ClientConnection } from './client-connection.js';

/**
 * Business side of the protocol: what each (already validated) command does.
 * No sockets, no JSON here, so it can be tested without a network.
 */
@Injectable()
export class CommandHandler {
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
