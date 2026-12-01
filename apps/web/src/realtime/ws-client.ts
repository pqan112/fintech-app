import {
  parseServerEvent,
  type ClientCommand,
  type ProtocolError,
  type ServerEvent,
} from '@fintech/shared';

/**
 * Thin wrapper around the browser's native WebSocket.
 *
 * Transport + boundary validation only: raw text in, typed ServerEvent out.
 * It knows nothing about React or what a PRICE_UPDATE means.
 * ONE socket, no retry logic: reconnect, backoff and heartbeat live in ConnectionManager
 * (Lesson 04). This status is the raw socket's, not the app's connection state.
 */

export type SocketStatus = 'idle' | 'connecting' | 'open' | 'closed';

export interface CloseInfo {
  /** 1000 = normal, 1001 = going away, 1006 = abnormal (no close frame, e.g. server died) */
  code: number;
  reason: string;
  wasClean: boolean;
}

type StatusListener = (status: SocketStatus, lastClose: CloseInfo | null) => void;
type EventListener = (event: ServerEvent) => void;
type InvalidFrameListener = (error: ProtocolError, raw: string) => void;

/** Lets tests inject a fake socket class instead of the real one. */
export type WebSocketConstructor = new (url: string) => WebSocket;

/** WebSocket.OPEN. Own constant so injected fakes do not need static fields. */
const READY_STATE_OPEN = 1;

export class WsClient {
  private socket: WebSocket | null = null;
  private status: SocketStatus = 'idle';
  private lastClose: CloseInfo | null = null;
  private readonly statusListeners = new Set<StatusListener>();
  private readonly eventListeners = new Set<EventListener>();
  private readonly invalidFrameListeners = new Set<InvalidFrameListener>();

  constructor(
    private readonly url: string,
    private readonly WebSocketImpl: WebSocketConstructor = WebSocket,
  ) {}

  getStatus(): SocketStatus {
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

  /**
   * Closes the socket and reports 'closed' AT ONCE (Lesson 04).
   *
   * The close handshake still runs in the background, but we stop listening now. On a
   * half-open connection (the reason a heartbeat closes it) the server's close frame may
   * never arrive, and the browser could wait a long time before firing 'close'.
   * Waiting for it would delay the reconnect for nothing.
   */
  close(code = 1000, reason = 'client closed'): void {
    const socket = this.socket;
    if (!socket) return;
    this.detach(socket);
    socket.close(code, reason);
    this.lastClose = { code, reason, wasClean: code === 1000 };
    this.setStatus('closed');
  }

  /** The only way to send in normal code: the compiler checks the command shape. */
  send(command: ClientCommand): void {
    this.sendText(JSON.stringify(command), command.type);
  }

  /** DEBUG ONLY: sends arbitrary text, to watch the server reject bad frames. */
  sendRaw(text: string): void {
    this.sendText(text, 'raw frame');
  }

  /** Returns an unsubscribe function. Always call it on cleanup. */
  onStatus(listener: StatusListener): () => void {
    this.statusListeners.add(listener);
    return () => this.statusListeners.delete(listener);
  }

  /** Receives only frames that passed validation. */
  onEvent(listener: EventListener): () => void {
    this.eventListeners.add(listener);
    return () => this.eventListeners.delete(listener);
  }

  /** Receives frames the server sent that broke the contract. They never reach onEvent. */
  onInvalidFrame(listener: InvalidFrameListener): () => void {
    this.invalidFrameListeners.add(listener);
    return () => this.invalidFrameListeners.delete(listener);
  }

  private sendText(text: string, label: string): void {
    if (!this.socket || this.socket.readyState !== READY_STATE_OPEN) {
      // Fail loudly: silently dropping a message hides bugs.
      throw new Error(`Cannot send ${label}: socket is ${this.status}`);
    }
    this.socket.send(text);
  }

  private handleMessage(raw: unknown): void {
    if (typeof raw !== 'string') {
      this.reject({ code: 'INVALID_MESSAGE', message: 'Binary frames are not supported' }, '');
      return;
    }
    // Boundary: from here on, the rest of the app only ever sees a typed ServerEvent.
    const result = parseServerEvent(raw);
    if (!result.ok) {
      this.reject(result.error, raw);
      return;
    }
    for (const listener of this.eventListeners) listener(result.value);
  }

  private reject(error: ProtocolError, raw: string): void {
    console.warn('[ws] rejected frame', error, raw);
    for (const listener of this.invalidFrameListeners) listener(error, raw);
  }

  private setStatus(status: SocketStatus): void {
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
