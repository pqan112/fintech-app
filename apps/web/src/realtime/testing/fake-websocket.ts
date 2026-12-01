import type { WebSocketConstructor } from '../ws-client';

/** Minimal stand-in for the browser WebSocket. Test code plays the "server" and the network. */
export class FakeWebSocket {
  static instances: FakeWebSocket[] = [];
  readyState = 0; // CONNECTING
  sent: string[] = [];
  closedWith: { code: number; reason: string } | null = null;
  onopen: ((ev: unknown) => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onerror: ((ev: unknown) => void) | null = null;
  onclose: ((ev: { code: number; reason: string; wasClean: boolean }) => void) | null = null;

  constructor(public url: string) {
    FakeWebSocket.instances.push(this);
  }

  send(data: string) {
    this.sent.push(data);
  }

  close(code = 1000, reason = '') {
    this.readyState = 3;
    this.closedWith = { code, reason };
    this.onclose?.({ code, reason, wasClean: true });
  }

  // --- helpers that simulate the server/network
  serverAccepts() {
    this.readyState = 1;
    this.onopen?.({});
  }

  serverSends(data: unknown) {
    this.onmessage?.({ data: typeof data === 'string' ? data : JSON.stringify(data) });
  }

  /** Connection lost without a close frame (or connect refused): code 1006. */
  networkDrops() {
    this.readyState = 3;
    this.onclose?.({ code: 1006, reason: '', wasClean: false });
  }

  /** Parsed commands this socket sent. */
  commands(): Array<{ type: string; requestId: string; payload: unknown }> {
    return this.sent.map(
      (s) => JSON.parse(s) as { type: string; requestId: string; payload: unknown },
    );
  }
}

export const Fake = FakeWebSocket as unknown as WebSocketConstructor;
export const lastSocket = () => FakeWebSocket.instances.at(-1)!;
