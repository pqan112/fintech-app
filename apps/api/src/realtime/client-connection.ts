import {
  SERVER_EVENT,
  SYMBOLS,
  type ControlEventType,
  type MarketSymbol,
  type ServerEvent,
  type ServerEventPayload,
} from '@fintech/shared';
import type { Socket } from 'socket.io';
import { TokenBucket } from './token-bucket.js';

/** Lesson 14: per-connection command rate limit (token bucket). */
export const COMMAND_BURST = 40;
export const COMMANDS_PER_SECOND = 20;
/** This many refused commands IN A ROW and the client is disconnected. */
export const RATE_LIMIT_CLOSE_AFTER = 100;

/**
 * allow: handle it. reject-first: refuse and tell the client (RATE_LIMITED) once.
 * reject: refuse silently (answering every spam message would double the traffic).
 * close: the client keeps flooding; disconnect it.
 */
export type RateVerdict = 'allow' | 'reject-first' | 'reject' | 'close';

/**
 * Server-side state of one Socket.IO connection: the things Socket.IO does NOT keep for us.
 *
 * - control seq: every CONTROL frame (WELCOME, SERVER_TIME...) gets this connection's next seq,
 *   built here so no handler can forget seq or timestamp (Lesson 05 envelope).
 * - rate limit: one token bucket per connection (Lesson 14).
 *
 * Gone with the migration: the subscriptions Set (now Socket.IO rooms), the ping/pong heartbeat
 * (now Engine.IO), readyState checks and bufferedAmount (Socket.IO owns the transport).
 */
export class ClientConnection {
  /** Last seq sent on this connection's "control" stream. Market streams have their own. */
  private controlSeq = 0;
  /** Refused commands since the last accepted one. */
  private rejectedStreak = 0;

  constructor(
    readonly socket: Socket,
    private readonly commands: TokenBucket = new TokenBucket(COMMAND_BURST, COMMANDS_PER_SECOND),
  ) {}

  get id(): string {
    return this.socket.id;
  }

  /**
   * Subscriptions are Socket.IO ROOMS named after the symbol. The publisher then sends a price
   * with one call, io.to('BTCUSDT').emit(...), and Socket.IO encodes it once for all members.
   * Rooms die with the session: after a reconnect the client must SUBSCRIBE again.
   */
  join(symbols: readonly MarketSymbol[]): void {
    void this.socket.join([...symbols]);
  }

  leave(symbols: readonly MarketSymbol[]): void {
    for (const symbol of symbols) void this.socket.leave(symbol);
  }

  /** Stable order (SYMBOLS order), so the reply does not depend on join order. */
  get subscriptions(): MarketSymbol[] {
    return SYMBOLS.filter((symbol) => this.socket.rooms.has(symbol));
  }

  /**
   * Type-safe send of a control event: the payload must match the type, and market event
   * types do not compile here (they must carry their stream's seq, not this connection's).
   */
  send<T extends ControlEventType>(type: T, payload: ServerEventPayload<T>): void {
    // A disconnected socket cannot send. Do not burn a seq number on a frame never sent.
    if (!this.socket.connected) return;
    this.controlSeq += 1;
    this.socket.emit(SERVER_EVENT, {
      type,
      stream: 'control',
      seq: this.controlSeq,
      timestamp: new Date().toISOString(),
      payload,
    });
  }

  /** Lesson 05: a frame already numbered by its stream (used for RESYNC replays). */
  sendFrame(event: ServerEvent): void {
    this.socket.emit(SERVER_EVENT, event);
  }

  /** Lesson 14: one incoming command = one token. */
  rateLimit(): RateVerdict {
    if (this.commands.take()) {
      this.rejectedStreak = 0;
      return 'allow';
    }
    this.rejectedStreak += 1;
    // Exactly once: the disconnect happens a moment later (see the gateway), and packets
    // still arriving meanwhile must not trigger it again.
    if (this.rejectedStreak === RATE_LIMIT_CLOSE_AFTER) return 'close';
    return this.rejectedStreak === 1 ? 'reject-first' : 'reject';
  }

  /**
   * Debug "Simulate Network Failure": closes the underlying transport. The client sees
   * reason "transport close" and Socket.IO reconnects by itself (with backoff + jitter).
   */
  dropTransport(): void {
    this.socket.conn.close();
  }

  /**
   * Server-side disconnect. The client sees "io server disconnect" and does NOT reconnect
   * automatically: Socket.IO assumes the server meant it (kicked for abuse, logged out).
   */
  kick(): void {
    this.socket.disconnect(true);
  }
}
