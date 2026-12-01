import type { ClientCommand, MarketSymbol, ProtocolError, ServerEvent } from '@fintech/shared';
import { backoffDelay, DEFAULT_BACKOFF, type BackoffOptions } from './backoff';
import type { CloseInfo, SocketStatus, WsClient } from './ws-client';

/**
 * Lesson 04: the connection lifecycle as an explicit state machine.
 *
 *   DISCONNECTED ──connect()──► CONNECTING ──open──► CONNECTED
 *        ▲                                              │ socket lost (1006, heartbeat timeout…)
 *        │ disconnect()                                 ▼
 *        └──────────────── (any state) ◄──────── RECONNECTING ──wait backoff──► new socket
 *                                                   ▲      │ open
 *                                         fail ─────┘      ▼
 *                                                      RESYNCING ──SUBSCRIBED──► CONNECTED
 *
 * WsClient stays a dumb transport (one socket). This class decides WHEN to open sockets.
 * React only reads getSnapshot() and calls the public methods.
 */
export type ConnectionState =
  'DISCONNECTED' | 'CONNECTING' | 'CONNECTED' | 'RECONNECTING' | 'RESYNCING';

export interface ConnectionSnapshot {
  state: ConnectionState;
  /** Failed attempts in a row. Drives the backoff. Reset once a heartbeat round trip succeeds. */
  attempt: number;
  /** Successful reconnects since the page loaded (manual Connect does not count). */
  reconnectCount: number;
  /** Delay picked for the pending retry (RECONNECTING only), and when it fires (epoch ms). */
  nextRetryInMs: number | null;
  nextRetryAt: number | null;
  /** Round-trip time of the last PING → PONG. */
  rttMs: number | null;
  lastClose: CloseInfo | null;
  /** Debug: the current socket ignores everything it receives (simulated half-open). */
  frozen: boolean;
}

export const INITIAL_SNAPSHOT: ConnectionSnapshot = {
  state: 'DISCONNECTED',
  attempt: 0,
  reconnectCount: 0,
  nextRetryInMs: null,
  nextRetryAt: null,
  rttMs: null,
  lastClose: null,
  frozen: false,
};

export interface ConnectionManagerOptions {
  backoff?: BackoffOptions;
  pingIntervalMs?: number;
  pongTimeoutMs?: number;
  random?: () => number;
  now?: () => number;
}

/** Custom close code (4000-4999 are free for applications). */
export const HEARTBEAT_TIMEOUT_CODE = 4000;

/** Command without requestId: the manager fills it in. */
export type CommandInput = ClientCommand extends infer C
  ? C extends ClientCommand
    ? Omit<C, 'requestId'>
    : never
  : never;

type SnapshotListener = (snapshot: ConnectionSnapshot) => void;
type EventListener = (event: ServerEvent) => void;

export class ConnectionManager {
  private snapshot: ConnectionSnapshot = INITIAL_SNAPSHOT;
  /** What the USER wants to be subscribed to. Survives sockets; replayed in RESYNCING. */
  private readonly desired = new Set<MarketSymbol>();
  private nextRequestId = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private pongTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingPing: { requestId: string; sentAt: number } | null = null;
  private resyncRequestId: string | null = null;
  /** True while WE close the socket on purpose, so the 'closed' it reports is not a failure. */
  private closingOnPurpose = false;
  private readonly listeners = new Set<SnapshotListener>();
  private readonly eventListeners = new Set<EventListener>();
  private readonly unsubscribeClient: Array<() => void>;
  private readonly backoff: BackoffOptions;
  private readonly pingIntervalMs: number;
  private readonly pongTimeoutMs: number;
  private readonly random: () => number;
  private readonly now: () => number;

  constructor(
    private readonly client: WsClient,
    options: ConnectionManagerOptions = {},
  ) {
    this.backoff = options.backoff ?? DEFAULT_BACKOFF;
    this.pingIntervalMs = options.pingIntervalMs ?? 5000;
    this.pongTimeoutMs = options.pongTimeoutMs ?? 3000;
    this.random = options.random ?? Math.random;
    this.now = options.now ?? Date.now;
    this.unsubscribeClient = [
      client.onStatus((status, close) => this.onSocketStatus(status, close)),
      client.onEvent((event) => this.onSocketEvent(event)),
    ];
  }

  getSnapshot(): ConnectionSnapshot {
    return this.snapshot;
  }

  /** Returns an unsubscribe function. */
  subscribe(listener: SnapshotListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Validated server events, from whichever socket is current. */
  onEvent(listener: EventListener): () => void {
    this.eventListeners.add(listener);
    return () => this.eventListeners.delete(listener);
  }

  onInvalidFrame(listener: (error: ProtocolError, raw: string) => void): () => void {
    return this.client.onInvalidFrame(listener);
  }

  // ---------------------------------------------------------------- user actions

  /** First connect, or Connect after a manual Disconnect. */
  connect(): void {
    if (this.snapshot.state !== 'DISCONNECTED') return;
    this.update({ state: 'CONNECTING', attempt: 0 });
    this.client.connect();
  }

  /** Intentional close: never reconnect after this. */
  disconnect(): void {
    this.clearRetry();
    this.closeOnPurpose(1000, 'user clicked disconnect');
    this.update({ state: 'DISCONNECTED', nextRetryInMs: null, nextRetryAt: null });
  }

  /** "Reconnect" button: drop the current socket (if any) and try again NOW, skipping the wait. */
  reconnectNow(): void {
    this.clearRetry();
    this.closeOnPurpose(1000, 'manual reconnect');
    this.update({ state: 'RECONNECTING', nextRetryInMs: null, nextRetryAt: null });
    this.client.connect();
  }

  /** Debug: ask the server to kill the socket without a close frame (code 1006). */
  simulateNetworkFailure(): string {
    return this.send({ type: 'DEBUG_DROP_CONNECTION', payload: {} });
  }

  /**
   * Debug: from now on the CURRENT socket drops everything it receives, PONG included.
   * The socket stays OPEN: that is a half-open connection. Only the heartbeat can notice.
   * Ends when the socket is replaced.
   */
  freeze(): void {
    if (this.snapshot.state === 'CONNECTED' || this.snapshot.state === 'RESYNCING') {
      this.update({ frozen: true });
    }
  }

  /** Remembers the intent, and tells the server now if the socket is usable. */
  setSubscription(symbol: MarketSymbol, on: boolean): string | null {
    if (on) this.desired.add(symbol);
    else this.desired.delete(symbol);
    if (this.snapshot.state !== 'CONNECTED') return null; // RESYNCING will send it
    return this.send({ type: on ? 'SUBSCRIBE' : 'UNSUBSCRIBE', payload: { symbols: [symbol] } });
  }

  /** Adds a requestId and sends. Throws if the socket is not open (WsClient fails loudly). */
  send(command: CommandInput): string {
    const requestId = `req-${++this.nextRequestId}`;
    this.client.send({ ...command, requestId } as ClientCommand);
    return requestId;
  }

  /** DEBUG ONLY: arbitrary text (bad-frame buttons). */
  sendRaw(text: string): void {
    this.client.sendRaw(text);
  }

  /** Cleanup: timers, listeners, socket. Call on unmount. */
  dispose(): void {
    this.clearRetry();
    this.stopHeartbeat();
    this.closeOnPurpose(1000, 'disposed');
    for (const off of this.unsubscribeClient) off();
    this.listeners.clear();
    this.eventListeners.clear();
  }

  // ---------------------------------------------------------------- socket → state machine

  private onSocketStatus(status: SocketStatus, close: CloseInfo | null): void {
    if (status === 'open') this.onOpen();
    else if (status === 'closed') this.onClosed(close);
  }

  private onOpen(): void {
    const wasReconnect = this.snapshot.state === 'RECONNECTING';
    this.startHeartbeat();
    if (this.desired.size > 0) {
      // The old socket's subscriptions died with it. Ask again before calling ourselves live.
      this.update({ state: 'RESYNCING' });
      this.resyncRequestId = this.send({
        type: 'SUBSCRIBE',
        payload: { symbols: [...this.desired] },
      });
    } else {
      this.update({ state: 'CONNECTED' });
    }
    if (wasReconnect) this.update({ reconnectCount: this.snapshot.reconnectCount + 1 });
  }

  private onClosed(close: CloseInfo | null): void {
    this.stopHeartbeat();
    this.resyncRequestId = null;
    this.update({ lastClose: close, frozen: false });
    if (this.closingOnPurpose || this.snapshot.state === 'DISCONNECTED') return;
    this.scheduleReconnect();
  }

  private scheduleReconnect(): void {
    const delay = backoffDelay(this.snapshot.attempt, this.backoff, this.random);
    this.update({
      state: 'RECONNECTING',
      attempt: this.snapshot.attempt + 1,
      nextRetryInMs: delay,
      nextRetryAt: this.now() + delay,
    });
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      this.update({ nextRetryInMs: null, nextRetryAt: null });
      // State stays RECONNECTING while this socket connects. Failure → onClosed → next delay.
      this.client.connect();
    }, delay);
  }

  private onSocketEvent(event: ServerEvent): void {
    if (this.snapshot.frozen) return; // simulated half-open: nothing gets through

    if (event.type === 'PONG' && event.payload.requestId === this.pendingPing?.requestId) {
      this.onPong();
    }
    if (
      this.snapshot.state === 'RESYNCING' &&
      (event.type === 'SUBSCRIBED' || event.type === 'ERROR') &&
      event.payload.requestId === this.resyncRequestId
    ) {
      // ERROR also ends the resync: we are connected, the log shows what went wrong.
      this.resyncRequestId = null;
      this.update({ state: 'CONNECTED' });
    }
    for (const listener of this.eventListeners) listener(event);
  }

  // ---------------------------------------------------------------- heartbeat

  private startHeartbeat(): void {
    this.stopHeartbeat();
    this.pingTimer = setInterval(() => this.sendPing(), this.pingIntervalMs);
  }

  private stopHeartbeat(): void {
    if (this.pingTimer) clearInterval(this.pingTimer);
    if (this.pongTimer) clearTimeout(this.pongTimer);
    this.pingTimer = null;
    this.pongTimer = null;
    this.pendingPing = null;
  }

  private sendPing(): void {
    if (this.pendingPing) return; // the previous one is still waiting; its timer decides
    const requestId = this.send({ type: 'PING', payload: {} });
    this.pendingPing = { requestId, sentAt: this.now() };
    this.pongTimer = setTimeout(() => {
      // No PONG in time: the socket may still say OPEN, but nothing comes through.
      // Give up on it. client.close() reports 'closed' at once → onClosed → reconnect.
      this.client.close(HEARTBEAT_TIMEOUT_CODE, 'heartbeat timeout');
    }, this.pongTimeoutMs);
  }

  private onPong(): void {
    const sentAt = this.pendingPing!.sentAt;
    if (this.pongTimer) clearTimeout(this.pongTimer);
    this.pongTimer = null;
    this.pendingPing = null;
    // A full round trip worked, so the connection is really healthy: reset the backoff here,
    // not on 'open'. A server that accepts and then crashes at once would otherwise reset the
    // backoff every time and get hammered at the base delay.
    this.update({ rttMs: this.now() - sentAt, attempt: 0 });
  }

  // ---------------------------------------------------------------- helpers

  private closeOnPurpose(code: number, reason: string): void {
    this.stopHeartbeat();
    this.closingOnPurpose = true;
    try {
      this.client.close(code, reason); // reports 'closed' synchronously
    } finally {
      this.closingOnPurpose = false;
    }
  }

  private clearRetry(): void {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
  }

  /** Immutable snapshots: a new object per change, so React can compare by reference. */
  private update(patch: Partial<ConnectionSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    for (const listener of this.listeners) listener(this.snapshot);
  }
}
