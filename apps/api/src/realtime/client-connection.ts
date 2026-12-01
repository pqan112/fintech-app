import type { MarketSymbol, ServerEventPayload, ServerEventType } from '@fintech/shared';
import { WebSocket } from 'ws';

/**
 * Server-side state of one open socket, and the ONLY place that builds the envelope.
 * Every outgoing frame gets the next seq and a timestamp here, so no handler can forget them.
 */
export class ClientConnection {
  readonly subscriptions = new Set<MarketSymbol>();
  /** Last seq sent. Per connection for now; Lesson 05 revisits seq per stream + replay. */
  private seq = 0;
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

  /** Type-safe send: the payload must match the event type (checked by the compiler). */
  send<T extends ServerEventType>(type: T, payload: ServerEventPayload<T>): void {
    // A CLOSING/CLOSED socket cannot send. Do not burn a seq number on a frame never sent.
    if (this.socket.readyState !== WebSocket.OPEN) return;
    this.seq += 1;
    this.socket.send(
      JSON.stringify({ type, seq: this.seq, timestamp: new Date().toISOString(), payload }),
    );
  }
}
