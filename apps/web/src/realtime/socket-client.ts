import {
  parseCommandAck,
  parseServerEvent,
  SERVER_EVENT,
  SOCKET_PATH,
  type CommandPayload,
  type CommandReply,
  type CommandType,
  type ErrorCode,
  type MarketSymbol,
  type ProtocolError,
  type ServerEvent,
} from '@fintech/shared';
import { io, type ManagerOptions, type Socket, type SocketOptions } from 'socket.io-client';

/**
 * Socket.IO migration: replaces WsClient (transport) + ConnectionManager (lifecycle).
 *
 * What socket.io-client now does for us (was ~480 lines here, Lessons 01-04):
 * - reconnect with exponential backoff + jitter (reconnectionDelay, randomizationFactor);
 * - heartbeat: Engine.IO answers the server's pings; a dead link is noticed by pingTimeout;
 * - request/response matching: emitWithAck instead of requestId + a reply event;
 * - JSON framing, long-polling fallback when WebSocket is blocked.
 *
 * What stays ours, because Socket.IO does not do it:
 * - validation of every frame and every ack (zod, Lesson 02): its types are compile-time only;
 * - an explicit state for the UI, incl. RESYNCING (Lesson 04);
 * - re-subscribing after a NEW session: rooms die with the server-side socket;
 * - refusing commands while offline. By default socket.io-client BUFFERS them and sends them
 *   after the reconnect, seconds late (Lesson 13 measured 7 s). For orders that is wrong.
 * - seq, gaps and replay (StreamSync, Lesson 05): Socket.IO's own recovery loses events
 *   silently when the gap is too long, so we keep it OFF.
 */
export type ConnectionState =
  'DISCONNECTED' | 'CONNECTING' | 'CONNECTED' | 'RECONNECTING' | 'RESYNCING';

export interface ConnectionSnapshot {
  state: ConnectionState;
  /** Reconnect attempts in a row (from socket.io-client). Back to 0 once connected. */
  attempt: number;
  /** Successful reconnects since the page loaded (manual Connect does not count). */
  reconnectCount: number;
  /** Round-trip time of the last PING ack. */
  rttMs: number | null;
  /** Socket.IO's reason for the last disconnect: "transport close", "ping timeout", ... */
  lastDisconnect: string | null;
}

export const INITIAL_SNAPSHOT: ConnectionSnapshot = {
  state: 'DISCONNECTED',
  attempt: 0,
  reconnectCount: 0,
  rttMs: null,
  lastDisconnect: null,
};

/** No ack within this time → the command failed (the promise rejects). */
export const ACK_TIMEOUT_MS = 5000;
/** How often the debug panel's RTT is measured. Not a heartbeat: Engine.IO does that. */
export const RTT_INTERVAL_MS = 5000;

/** Why a command failed: a protocol error from the server, or one of ours. */
export class CommandError extends Error {
  constructor(
    readonly code: ErrorCode | 'OFFLINE' | 'TIMEOUT' | 'BAD_REPLY',
    message: string,
  ) {
    super(message);
    this.name = 'CommandError';
  }
}

/** Socket.IO options a test may override (fast reconnect, transports). */
export type SocketClientOptions = Partial<ManagerOptions & SocketOptions> & {
  ackTimeoutMs?: number;
  rttIntervalMs?: number;
};

type Listener<T> = (value: T) => void;

export class SocketClient {
  private readonly socket: Socket;
  private snapshot = INITIAL_SNAPSHOT;
  /** What the USER wants to be subscribed to. Survives sessions; sent again after a reconnect. */
  private readonly desired = new Set<MarketSymbol>();
  private everConnected = false;
  private readonly ackTimeoutMs: number;
  private readonly rttIntervalMs: number;
  private rttTimer: ReturnType<typeof setInterval> | null = null;
  private readonly snapshotListeners = new Set<Listener<ConnectionSnapshot>>();
  private readonly eventListeners = new Set<Listener<ServerEvent>>();
  private readonly invalidListeners = new Set<Listener<ProtocolError>>();
  private readonly subscriptionListeners = new Set<Listener<MarketSymbol[]>>();

  /** url undefined = the page's own origin (the Vite proxy forwards /ws to the api). */
  constructor(url?: string, options: SocketClientOptions = {}) {
    const {
      ackTimeoutMs = ACK_TIMEOUT_MS,
      rttIntervalMs = RTT_INTERVAL_MS,
      ...ioOptions
    } = options;
    this.ackTimeoutMs = ackTimeoutMs;
    this.rttIntervalMs = rttIntervalMs;
    const settings: Partial<ManagerOptions & SocketOptions> = {
      path: SOCKET_PATH,
      autoConnect: false,
      // Lesson 04's backoff, as configuration: 500 ms, x2 per attempt, capped at 10 s,
      // each delay randomised ±50% (jitter) so 10 000 clients do not retry in the same second.
      reconnectionDelay: 500,
      reconnectionDelayMax: 10_000,
      randomizationFactor: 0.5,
      ...ioOptions,
    };
    this.socket = url === undefined ? io(settings) : io(url, settings);

    this.socket.on('connect', () => this.onConnect());
    this.socket.on('disconnect', (reason) => this.onDisconnect(reason));
    this.socket.on('connect_error', (err) => this.onConnectError(err));
    // Manager-level event: socket.io-client is about to try again (attempt 1, 2, 3...).
    this.socket.io.on('reconnect_attempt', (attempt) =>
      this.update({ state: 'RECONNECTING', attempt }),
    );
    // Every pushed frame arrives on ONE event name and goes through the shared validator.
    this.socket.on(SERVER_EVENT, (value: unknown) => {
      const result = parseServerEvent(value);
      if (!result.ok) {
        for (const listener of this.invalidListeners) listener(result.error);
        return;
      }
      for (const listener of this.eventListeners) listener(result.value);
    });
  }

  // ---------------------------------------------------------------- subscriptions (for the app)

  getSnapshot(): ConnectionSnapshot {
    return this.snapshot;
  }

  subscribe(listener: Listener<ConnectionSnapshot>): () => void {
    this.snapshotListeners.add(listener);
    return () => this.snapshotListeners.delete(listener);
  }

  /** Validated server events. */
  onEvent(listener: Listener<ServerEvent>): () => void {
    this.eventListeners.add(listener);
    return () => this.eventListeners.delete(listener);
  }

  onInvalidFrame(listener: Listener<ProtocolError>): () => void {
    this.invalidListeners.add(listener);
    return () => this.invalidListeners.delete(listener);
  }

  /**
   * The server's subscription list after every SUBSCRIBE/UNSUBSCRIBE ack. Called SYNCHRONOUSLY
   * inside the ack callback: a market frame of a newly joined room may be the very next packet,
   * and StreamSync must know about the subscription before it sees that frame.
   */
  onSubscriptions(listener: Listener<MarketSymbol[]>): () => void {
    this.subscriptionListeners.add(listener);
    return () => this.subscriptionListeners.delete(listener);
  }

  // ---------------------------------------------------------------- user actions

  /** First connect, or Connect after a manual Disconnect. */
  connect(): void {
    if (this.snapshot.state !== 'DISCONNECTED') return;
    this.update({ state: 'CONNECTING', attempt: 0 });
    this.socket.connect();
  }

  /** Intentional close: socket.io-client never reconnects after this ("io client disconnect"). */
  disconnect(): void {
    this.socket.disconnect();
    this.update({ state: 'DISCONNECTED' });
  }

  /** "Reconnect" button: drop the session and open a new one now. */
  reconnectNow(): void {
    this.socket.disconnect();
    this.update({ state: 'RECONNECTING' });
    this.socket.connect();
  }

  /** Debug: the server closes our transport → "transport close" → automatic reconnect. */
  simulateNetworkFailure(): Promise<CommandReply<'DEBUG_DROP_CONNECTION'>> {
    return this.request('DEBUG_DROP_CONNECTION', {});
  }

  /** Remembers the intent, and tells the server now if connected (else the reconnect will). */
  setSubscription(symbol: MarketSymbol, on: boolean): Promise<MarketSymbol[]> | null {
    if (on) this.desired.add(symbol);
    else this.desired.delete(symbol);
    if (this.snapshot.state !== 'CONNECTED') return null;
    return this.request(on ? 'SUBSCRIBE' : 'UNSUBSCRIBE', { symbols: [symbol] }, (reply) =>
      this.emitSubscriptions(reply.subscriptions),
    ).then((reply) => reply.subscriptions);
  }

  /**
   * Sends a command and resolves with its validated reply. Rejects with a CommandError when:
   * offline (refused HERE, never buffered), no ack in time, a malformed ack, or a server error.
   * `onReply` runs synchronously inside the ack callback, before any later packet is handled.
   */
  request<T extends CommandType>(
    type: T,
    payload: CommandPayload<T>,
    onReply?: (reply: CommandReply<T>) => void,
  ): Promise<CommandReply<T>> {
    return this.send(type, payload, (raw) => {
      const result = parseCommandAck(type, raw);
      if (!result.ok) throw new CommandError('BAD_REPLY', `${type}: ${result.error.message}`);
      const ack = result.value;
      if (!ack.ok) throw new CommandError(ack.error.code, ack.error.message);
      onReply?.(ack.data);
      return ack.data;
    });
  }

  /** DEBUG ONLY (bad-frame buttons): any event name, any payload, the raw ack back. */
  rawRequest(event: string, payload: unknown): Promise<unknown> {
    return this.send(event, payload, (raw) => raw);
  }

  /**
   * emit + ack with a timeout. `convert` runs INSIDE the ack callback (a promise's .then would
   * run later, after the packets that followed the ack).
   */
  private send<R>(event: string, payload: unknown, convert: (raw: unknown) => R): Promise<R> {
    // THE guard against Socket.IO's send buffer: offline means "fail now", not "send later".
    if (!this.socket.connected) {
      return Promise.reject(new CommandError('OFFLINE', `${event}: not connected`));
    }
    return new Promise((resolve, reject) => {
      this.socket
        .timeout(this.ackTimeoutMs)
        .emit(event, payload, (err: Error | null, raw: unknown) => {
          if (err) {
            reject(new CommandError('TIMEOUT', `${event}: no ack within ${this.ackTimeoutMs} ms`));
            return;
          }
          try {
            resolve(convert(raw));
          } catch (error) {
            reject(error as Error);
          }
        });
    });
  }

  /** Cleanup: timers, listeners, socket. Call on unmount. */
  dispose(): void {
    this.stopRtt();
    this.socket.removeAllListeners();
    this.socket.io.removeAllListeners();
    this.socket.disconnect();
    this.snapshotListeners.clear();
    this.eventListeners.clear();
    this.invalidListeners.clear();
    this.subscriptionListeners.clear();
  }

  // ---------------------------------------------------------------- socket.io events → state

  private onConnect(): void {
    const wasReconnect = this.everConnected;
    this.everConnected = true;
    this.startRtt();
    this.update({
      attempt: 0,
      reconnectCount: this.snapshot.reconnectCount + (wasReconnect ? 1 : 0),
    });
    if (this.desired.size === 0) {
      this.update({ state: 'CONNECTED' });
      return;
    }
    // A NEW server-side socket has no rooms: ask again before calling ourselves live.
    this.update({ state: 'RESYNCING' });
    this.request('SUBSCRIBE', { symbols: [...this.desired] }, (reply) =>
      this.emitSubscriptions(reply.subscriptions),
    )
      .catch(() => undefined) // the log shows the error; we are connected anyway
      .finally(() => {
        if (this.socket.connected) this.update({ state: 'CONNECTED' });
      });
  }

  private onDisconnect(reason: Socket.DisconnectReason): void {
    this.stopRtt();
    // socket.active: socket.io-client will reconnect by itself. False after our disconnect()
    // and after a server-side disconnect ("io server disconnect"): those are deliberate.
    this.update({
      lastDisconnect: reason,
      state: this.socket.active ? 'RECONNECTING' : 'DISCONNECTED',
    });
  }

  private onConnectError(err: Error): void {
    // Refused by the server (e.g. Origin not allowed): socket.active is false, no retry.
    this.update({
      lastDisconnect: `connect_error: ${err.message}`,
      ...(this.socket.active ? {} : { state: 'DISCONNECTED' as const }),
    });
  }

  // ---------------------------------------------------------------- RTT (debug panel only)

  private startRtt(): void {
    this.stopRtt();
    this.rttTimer = setInterval(() => {
      const sentAt = Date.now();
      this.request('PING', {}).then(
        () => this.update({ rttMs: Date.now() - sentAt }),
        () => undefined, // a lost ping is not our problem: Engine.IO's heartbeat decides liveness
      );
    }, this.rttIntervalMs);
  }

  private stopRtt(): void {
    if (this.rttTimer) clearInterval(this.rttTimer);
    this.rttTimer = null;
  }

  // ---------------------------------------------------------------- helpers

  private emitSubscriptions(subscriptions: MarketSymbol[]): void {
    for (const listener of this.subscriptionListeners) listener(subscriptions);
  }

  /** Immutable snapshots: a new object per change, so React can compare by reference. */
  private update(patch: Partial<ConnectionSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    for (const listener of this.snapshotListeners) listener(this.snapshot);
  }
}
