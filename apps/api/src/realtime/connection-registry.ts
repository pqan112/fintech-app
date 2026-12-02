import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type { MarketSymbol } from '@fintech/shared';
import type { WebSocket } from 'ws';
import { ServerMetrics } from '../observability/server-metrics.js';
import { ClientConnection } from './client-connection.js';

/** All open connections. Shared by the gateway (add/remove) and publishers (who to send to). */
@Injectable()
export class ConnectionRegistry {
  private readonly connections = new Map<WebSocket, ClientConnection>();

  constructor(private readonly metrics: ServerMetrics) {}

  add(socket: WebSocket): ClientConnection {
    // Lesson 14: every connection reports sent / dropped frames to the server metrics.
    const connection = new ClientConnection(randomUUID(), socket, this.metrics);
    this.connections.set(socket, connection);
    return connection;
  }

  remove(socket: WebSocket): ClientConnection | undefined {
    const connection = this.connections.get(socket);
    this.connections.delete(socket);
    return connection;
  }

  get(socket: WebSocket): ClientConnection | undefined {
    return this.connections.get(socket);
  }

  get size(): number {
    return this.connections.size;
  }

  all(): IterableIterator<ClientConnection> {
    return this.connections.values();
  }

  subscribersOf(symbol: MarketSymbol): ClientConnection[] {
    return [...this.connections.values()].filter((c) => c.subscriptions.has(symbol));
  }
}
