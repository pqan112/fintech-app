/**
 * Lesson 01: a thin wrapper around the browser's native WebSocket.
 *
 * Transport only: it knows about sockets, not about React or market data.
 * No reconnect yet (Lesson 04) and no typed protocol yet (Lesson 02).
 */

export type ConnectionStatus = 'idle' | 'connecting' | 'open' | 'closed';

export interface CloseInfo {
  /** 1000 = normal, 1001 = going away, 1006 = abnormal (no close frame, e.g. server died) */
  code: number;
  reason: string;
  wasClean: boolean;
}

/** Temporary shape, matching Nest WsAdapter's `{ event, data }`. Replaced in Lesson 02. */
export interface IncomingMessage {
  event: string;
  data: unknown;
}

type StatusListener = (status: ConnectionStatus, lastClose: CloseInfo | null) => void;
type MessageListener = (message: IncomingMessage) => void;

/** Lets tests inject a fake socket class instead of the real one. */
export type WebSocketConstructor = new (url: string) => WebSocket;

/** WebSocket.OPEN. Own constant so injected fakes do not need static fields. */
const READY_STATE_OPEN = 1;

export class WsClient {
  private socket: WebSocket | null = null;
  private status: ConnectionStatus = 'idle';
  private lastClose: CloseInfo | null = null;
  private readonly statusListeners = new Set<StatusListener>();
  private readonly messageListeners = new Set<MessageListener>();

  constructor(
    private readonly url: string,
    private readonly WebSocketImpl: WebSocketConstructor = WebSocket,
  ) {}

  getStatus(): ConnectionStatus {
    return this.status;
  }

  getLastClose(): CloseInfo | null {
    return this.lastClose;
  }

  connect(): void {
    // One socket per client. A second connect() while connecting/open is a no-op,
    // otherwise we would leak sockets that nobody closes.
    if (this.socket) return;

    const socket = new this.WebSocketImpl(this.url);
    this.socket = socket;
    this.setStatus('connecting');

    socket.onopen = () => this.setStatus('open');
    socket.onmessage = (ev: MessageEvent) => this.handleMessage(ev.data);
    // The browser never exposes error details (security). A close event always follows.
    socket.onerror = () => {};
    socket.onclose = (ev: CloseEvent) => {
      this.detach(socket);
      this.lastClose = { code: ev.code, reason: ev.reason, wasClean: ev.wasClean };
      this.setStatus('closed');
    };
  }

  /** Starts the closing handshake. Status becomes 'closed' when the close event arrives. */
  close(code = 1000, reason = 'client closed'): void {
    this.socket?.close(code, reason);
  }

  send(event: string, data: unknown): void {
    if (!this.socket || this.socket.readyState !== READY_STATE_OPEN) {
      // Fail loudly: silently dropping a message hides bugs.
      throw new Error(`Cannot send "${event}": socket is ${this.status}`);
    }
    this.socket.send(JSON.stringify({ event, data }));
  }

  /** Returns an unsubscribe function. Always call it on cleanup. */
  onStatus(listener: StatusListener): () => void {
    this.statusListeners.add(listener);
    return () => this.statusListeners.delete(listener);
  }

  onMessage(listener: MessageListener): () => void {
    this.messageListeners.add(listener);
    return () => this.messageListeners.delete(listener);
  }

  private handleMessage(raw: unknown): void {
    if (typeof raw !== 'string') return; // binary frames are not used yet
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      console.warn('[ws] ignoring non-JSON frame', raw);
      return;
    }
    if (!isIncomingMessage(parsed)) {
      console.warn('[ws] ignoring frame without "event"', parsed);
      return;
    }
    for (const listener of this.messageListeners) listener(parsed);
  }

  private setStatus(status: ConnectionStatus): void {
    this.status = status;
    for (const listener of this.statusListeners) listener(status, this.lastClose);
  }

  private detach(socket: WebSocket): void {
    socket.onopen = null;
    socket.onmessage = null;
    socket.onerror = null;
    socket.onclose = null;
    if (this.socket === socket) this.socket = null;
  }
}

function isIncomingMessage(value: unknown): value is IncomingMessage {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { event?: unknown }).event === 'string'
  );
}
