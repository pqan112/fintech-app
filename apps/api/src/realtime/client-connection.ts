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

  constructor(
    readonly id: string,
    private readonly socket: WebSocket,
  ) {}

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
