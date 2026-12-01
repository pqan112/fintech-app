import { beforeEach, describe, expect, it, vi } from 'vitest';
import { WsClient, type ConnectionStatus, type WebSocketConstructor } from './ws-client';

/** Minimal stand-in for the browser WebSocket. Test code plays the "server" side. */
class FakeWebSocket {
  static instances: FakeWebSocket[] = [];
  readyState = 0; // CONNECTING
  sent: string[] = [];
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
    this.onclose?.({ code, reason, wasClean: true });
  }

  // --- helpers that simulate the server/network
  serverAccepts() {
    this.readyState = 1;
    this.onopen?.({});
  }

  serverSends(data: unknown) {
    this.onmessage?.({ data });
  }

  networkDrops() {
    this.readyState = 3;
    this.onclose?.({ code: 1006, reason: '', wasClean: false });
  }
}

const Fake = FakeWebSocket as unknown as WebSocketConstructor;
const lastSocket = () => FakeWebSocket.instances.at(-1)!;

describe('WsClient', () => {
  beforeEach(() => {
    FakeWebSocket.instances = [];
  });

  it('moves idle → connecting → open → closed', () => {
    const client = new WsClient('ws://test/ws', Fake);
    const seen: ConnectionStatus[] = [];
    client.onStatus((s) => seen.push(s));

    expect(client.getStatus()).toBe('idle');
    client.connect();
    lastSocket().serverAccepts();
    client.close();

    expect(seen).toEqual(['connecting', 'open', 'closed']);
    expect(client.getLastClose()).toEqual({ code: 1000, reason: 'client closed', wasClean: true });
  });

  it('records an abnormal close (1006) when the network drops', () => {
    const client = new WsClient('ws://test/ws', Fake);
    client.connect();
    lastSocket().serverAccepts();
    lastSocket().networkDrops();

    expect(client.getStatus()).toBe('closed');
    expect(client.getLastClose()).toMatchObject({ code: 1006, wasClean: false });
  });

  it('does not open a second socket while one is active', () => {
    const client = new WsClient('ws://test/ws', Fake);
    client.connect();
    client.connect();
    expect(FakeWebSocket.instances).toHaveLength(1);
  });

  it('can connect again after the socket closed', () => {
    const client = new WsClient('ws://test/ws', Fake);
    client.connect();
    lastSocket().networkDrops();
    client.connect();
    expect(FakeWebSocket.instances).toHaveLength(2);
  });

  it('throws when sending before the socket is open', () => {
    const client = new WsClient('ws://test/ws', Fake);
    client.connect();
    expect(() => client.send('echo', 'hi')).toThrow(/connecting/);
  });

  it('serialises outgoing messages as { event, data }', () => {
    const client = new WsClient('ws://test/ws', Fake);
    client.connect();
    lastSocket().serverAccepts();
    client.send('echo', { a: 1 });
    expect(lastSocket().sent).toEqual(['{"event":"echo","data":{"a":1}}']);
  });

  it('delivers parsed messages and ignores malformed frames', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const client = new WsClient('ws://test/ws', Fake);
    const received: unknown[] = [];
    client.onMessage((m) => received.push(m));
    client.connect();
    lastSocket().serverAccepts();

    lastSocket().serverSends('{"event":"welcome","data":{"clientId":"c1"}}');
    lastSocket().serverSends('not json');
    lastSocket().serverSends('{"no":"event"}');

    expect(received).toEqual([{ event: 'welcome', data: { clientId: 'c1' } }]);
    expect(warn).toHaveBeenCalledTimes(2);
    warn.mockRestore();
  });

  it('stops notifying after unsubscribe', () => {
    const client = new WsClient('ws://test/ws', Fake);
    const listener = vi.fn();
    const unsubscribe = client.onMessage(listener);
    client.connect();
    lastSocket().serverAccepts();

    unsubscribe();
    lastSocket().serverSends('{"event":"server-time","data":"x"}');

    expect(listener).not.toHaveBeenCalled();
  });

  it('detaches handlers from a closed socket', () => {
    const client = new WsClient('ws://test/ws', Fake);
    client.connect();
    const socket = lastSocket();
    socket.networkDrops();
    expect(socket.onmessage).toBeNull();
    expect(socket.onclose).toBeNull();
  });
});
