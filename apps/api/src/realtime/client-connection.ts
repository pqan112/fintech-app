import type { ControlEventType, MarketSymbol, ServerEventPayload } from '@fintech/shared';
import { WebSocket } from 'ws';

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

  constructor(
    readonly id: string,
    private readonly socket: WebSocket,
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

  /**
   * Type-safe send of a control event: the payload must match the type, and market event
   * types do not compile here (they must carry their stream's seq, not this connection's).
   */
  send<T extends ControlEventType>(type: T, payload: ServerEventPayload<T>): void {
    // A CLOSING/CLOSED socket cannot send. Do not burn a seq number on a frame never sent.
    if (this.socket.readyState !== WebSocket.OPEN) return;
    this.controlSeq += 1;
    this.socket.send(
      JSON.stringify({
        type,
        stream: 'control',
        seq: this.controlSeq,
        timestamp: new Date().toISOString(),
        payload,
      }),
    );
  }

  /** Lesson 05: a frame already numbered and serialised by MarketStream (live or replayed). */
  sendFrame(frame: string): void {
    if (this.socket.readyState !== WebSocket.OPEN) return;
    this.socket.send(frame);
  }
}
