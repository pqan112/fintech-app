import type { ControlEventType, MarketSymbol, ServerEventPayload } from '@fintech/shared';
import { WebSocket } from 'ws';
import { TokenBucket } from './token-bucket.js';

/**
 * Lesson 14: where a connection reports what it sent or dropped (ServerMetrics in the app).
 * An interface, so ClientConnection does not depend on the metrics implementation.
 */
export interface ConnectionObserver {
  sent(bytes: number): void;
  dropped(): void;
  terminatedSlow(): void;
}

const NO_OBSERVER: ConnectionObserver = { sent() {}, dropped() {}, terminatedSlow() {} };

/**
 * Lesson 14: slow consumer limits, in bytes queued for one client (socket.bufferedAmount).
 *
 *   ≤ 1 MB   send normally
 *   > 1 MB   DROP stream frames (market, orders, transactions). Safe because every stream has
 *            a seq: the client sees a gap and recovers (replay or REST snapshot, Lessons 05-06).
 *            Control frames (WELCOME, PONG, ERROR...) are still sent.
 *   > 8 MB   terminate: the client is not catching up. It reconnects and resyncs.
 *
 * Without this, one phone on a bad network at 1000 msg/s makes the server buffer every frame
 * in RAM for it, forever. Ten such clients and the process runs out of memory for everyone.
 */
export const SLOW_DROP_BYTES = 1024 * 1024;
export const SLOW_TERMINATE_BYTES = 8 * 1024 * 1024;

/** Lesson 14: per-connection command rate limit (token bucket). */
export const COMMAND_BURST = 40;
export const COMMANDS_PER_SECOND = 20;
/** This many refused commands IN A ROW and the socket is closed (1008 policy violation). */
export const RATE_LIMIT_CLOSE_AFTER = 100;
export const POLICY_VIOLATION = 1008;

/**
 * allow: handle it. reject-first: refuse and tell the client (ERROR RATE_LIMITED) once.
 * reject: refuse silently (answering every spam frame would double the traffic).
 * close: the client keeps flooding; close it.
 */
export type RateVerdict = 'allow' | 'reject-first' | 'reject' | 'close';

/**
 * Server-side state of one open socket.
 *
 * Builds the envelope of every CONTROL frame (stream "control", per-connection seq), so no
 * handler can forget seq or timestamp. Market frames arrive already built and numbered by
 * MarketStream (Lesson 05) and go out through sendFrame().
 */
export class ClientConnection {
  readonly subscriptions = new Set<MarketSymbol>();
  /** Last seq sent on this connection's "control" stream. Market streams have their own. */
  private controlSeq = 0;
  /** Lesson 04: a protocol-level ping was sent and its pong has not come back yet. */
  private awaitingPong = false;

  /** Refused commands since the last accepted one. */
  private rejectedStreak = 0;

  constructor(
    readonly id: string,
    private readonly socket: WebSocket,
    private readonly observer: ConnectionObserver = NO_OBSERVER,
    private readonly commands: TokenBucket = new TokenBucket(COMMAND_BURST, COMMANDS_PER_SECOND),
  ) {
    // Browsers answer ws ping frames automatically; no app code runs on the client for this.
    socket.on('pong', () => {
      this.awaitingPong = false;
    });
  }

  /**
   * Server-side heartbeat, called every SERVER_HEARTBEAT_MS for every connection.
   *
   * If the previous ping is still unanswered, the peer is gone (laptop asleep, cable pulled,
   * half-open TCP): terminate the socket so it does not leak in the registry forever.
   * Otherwise send a new ping. Returns false when it terminated the socket.
   */
  heartbeat(): boolean {
    if (this.awaitingPong) {
      this.terminate();
      return false;
    }
    this.awaitingPong = true;
    this.socket.ping();
    return true;
  }

  /**
   * Destroys the TCP connection WITHOUT a close frame. The peer sees code 1006 (abnormal).
   * Used for dead peers and for the "Simulate Network Failure" debug control.
   */
  terminate(): void {
    this.socket.terminate();
  }

  /** Clean close with a code the client can read (e.g. 1008 policy violation). */
  close(code: number, reason: string): void {
    this.socket.close(code, reason);
  }

  /** Lesson 14: one incoming command = one token. */
  rateLimit(): RateVerdict {
    if (this.commands.take()) {
      this.rejectedStreak = 0;
      return 'allow';
    }
    this.rejectedStreak += 1;
    if (this.rejectedStreak >= RATE_LIMIT_CLOSE_AFTER) return 'close';
    return this.rejectedStreak === 1 ? 'reject-first' : 'reject';
  }

  /**
   * Type-safe send of a control event: the payload must match the type, and market event
   * types do not compile here (they must carry their stream's seq, not this connection's).
   */
  send<T extends ControlEventType>(type: T, payload: ServerEventPayload<T>): void {
    // A CLOSING/CLOSED socket cannot send. Do not burn a seq number on a frame never sent.
    if (this.socket.readyState !== WebSocket.OPEN || !this.withinHardLimit()) return;
    this.controlSeq += 1;
    const frame = JSON.stringify({
      type,
      stream: 'control',
      seq: this.controlSeq,
      timestamp: new Date().toISOString(),
      payload,
    });
    this.socket.send(frame);
    this.observer.sent(frame.length);
  }

  /** Lesson 05: a frame already numbered and serialised by MarketStream (live or replayed). */
  sendFrame(frame: string): void {
    if (this.socket.readyState !== WebSocket.OPEN || !this.withinHardLimit()) return;
    if (this.socket.bufferedAmount > SLOW_DROP_BYTES) {
      // Lesson 14: a stream frame, so it can be dropped: the client's seq check will notice.
      this.observer.dropped();
      return;
    }
    this.socket.send(frame);
    // length = UTF-16 code units, equal to bytes for our ASCII JSON. Cheaper than byteLength.
    this.observer.sent(frame.length);
  }

  /** false (and the socket terminated) when the client is hopelessly behind. */
  private withinHardLimit(): boolean {
    if (this.socket.bufferedAmount <= SLOW_TERMINATE_BYTES) return true;
    this.observer.terminatedSlow();
    this.terminate();
    return false;
  }
}
