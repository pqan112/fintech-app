import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import {
  SERVER_EVENT,
  type MarketStreamEvent,
  type MarketSymbol,
  type ServerEvent,
} from '@fintech/shared';
import type { Server, Socket } from 'socket.io';
import { ServerMetrics } from '../observability/server-metrics.js';
import { ClientConnection } from './client-connection.js';

/**
 * Lesson 14, slow consumers, measured in Engine.IO packets queued for one client
 * (socket.conn.writeBuffer: packets Socket.IO could not hand to the network yet).
 *
 *   ≤ 500    send normally
 *   > 500    the client joins the "slow" room and market frames SKIP it. Safe because market
 *            streams have a seq: when it catches up, the client sees the gap and RESYNCs.
 *   > 5000   disconnect: it is not catching up. It reconnects and resyncs.
 *
 * Socket.IO buffers without limit by default: one phone on a bad network at 1000 msg/s would
 * keep every frame in server RAM. Checked on a timer (cheap), not per frame.
 */
export const SLOW_DROP_PACKETS = 500;
export const SLOW_TERMINATE_PACKETS = 5000;
export const SLOW_CHECK_MS = 250;
const SLOW_ROOM = 'slow';

/**
 * Engine.IO keeps the packets it could not send yet in `writeBuffer`. It is marked private in
 * the typings, but it is the only measure of "how far behind is this client" Socket.IO has
 * (ws had the public bufferedAmount). Pinned by the slow-consumer test: an upgrade that
 * renames it fails that test instead of silently disabling the protection.
 */
function queuedPackets(socket: Socket): number {
  return (socket.conn as unknown as { writeBuffer: unknown[] }).writeBuffer.length;
}

/**
 * All open connections, and the ways to reach them. Shared by the gateway (add/remove) and the
 * publishers (market, orders, transactions).
 *
 * Socket.IO migration: "who is subscribed to BTCUSDT" is a ROOM now, so this class no longer
 * filters connections by hand. It keeps the ClientConnection of each socket (control seq,
 * rate limit) and the publishing policy (fan-out, slow consumers).
 */
@Injectable()
export class ConnectionRegistry implements OnModuleDestroy {
  private server: Server | null = null;
  private readonly connections = new Map<string, ClientConnection>();
  private slowTimer: NodeJS.Timeout | undefined;

  constructor(private readonly metrics: ServerMetrics) {}

  /** Called once by the gateway when Socket.IO is ready. */
  attach(server: Server): void {
    this.server = server;
    this.slowTimer = setInterval(() => this.checkSlowConsumers(), SLOW_CHECK_MS);
  }

  onModuleDestroy(): void {
    clearInterval(this.slowTimer);
  }

  add(socket: Socket): ClientConnection {
    const connection = new ClientConnection(socket);
    this.connections.set(socket.id, connection);
    return connection;
  }

  remove(socket: Socket): ClientConnection | undefined {
    const connection = this.connections.get(socket.id);
    this.connections.delete(socket.id);
    return connection;
  }

  get size(): number {
    return this.connections.size;
  }

  all(): IterableIterator<ClientConnection> {
    return this.connections.values();
  }

  /**
   * Market data → the symbol's room, minus slow clients. ONE emit: Socket.IO encodes the frame
   * once and writes the same bytes to every member (was a loop of sendFrame calls).
   */
  publishMarket(symbol: MarketSymbol, event: MarketStreamEvent): void {
    if (!this.server) return;
    this.countSkipped(symbol);
    this.server.to(symbol).except(SLOW_ROOM).emit(SERVER_EVENT, event);
  }

  /**
   * Orders and transactions → everyone (no users yet: "my orders" = all orders). Rare and
   * important, so slow clients are not skipped; the hard limit still disconnects them.
   */
  broadcast(event: ServerEvent): void {
    this.server?.emit(SERVER_EVENT, event);
  }

  /** Metrics: one skipped frame per slow member of the room. */
  private countSkipped(symbol: MarketSymbol): void {
    const rooms = this.server!.sockets.adapter.rooms;
    const slow = rooms.get(SLOW_ROOM);
    if (!slow) return;
    const members = rooms.get(symbol);
    for (const id of slow) if (members?.has(id)) this.metrics.dropped();
  }

  private checkSlowConsumers(): void {
    for (const { socket } of this.connections.values()) {
      const queued = queuedPackets(socket);
      if (queued > SLOW_TERMINATE_PACKETS) {
        this.metrics.terminatedSlow();
        socket.disconnect(true);
      } else if (queued > SLOW_DROP_PACKETS) {
        void socket.join(SLOW_ROOM);
      } else if (socket.rooms.has(SLOW_ROOM)) {
        void socket.leave(SLOW_ROOM);
      }
    }
  }
}
