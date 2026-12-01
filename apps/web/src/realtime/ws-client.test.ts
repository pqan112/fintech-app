import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ServerEvent } from '@fintech/shared';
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

const welcome: ServerEvent = {
  type: 'WELCOME',
  seq: 1,
  timestamp: '2026-12-01T10:00:00.000Z',
  payload: { clientId: 'c1', serverTime: '2026-12-01T10:00:00.000Z' },
};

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
    expect(() => client.send({ type: 'ECHO', requestId: 'r1', payload: { text: 'hi' } })).toThrow(
      /connecting/,
    );
  });

  it('serialises a typed command as JSON', () => {
    const client = new WsClient('ws://test/ws', Fake);
    client.connect();
    lastSocket().serverAccepts();
    client.send({ type: 'SUBSCRIBE', requestId: 'r1', payload: { symbols: ['BTCUSDT'] } });
    expect(JSON.parse(lastSocket().sent[0]!)).toEqual({
      type: 'SUBSCRIBE',
      requestId: 'r1',
      payload: { symbols: ['BTCUSDT'] },
    });
  });

  it('delivers valid events and routes invalid frames to onInvalidFrame', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const client = new WsClient('ws://test/ws', Fake);
    const events: ServerEvent[] = [];
    const invalid: string[] = [];
    client.onEvent((e) => events.push(e));
    client.onInvalidFrame((error) => invalid.push(error.code));
    client.connect();
    lastSocket().serverAccepts();

    lastSocket().serverSends(JSON.stringify(welcome));
    lastSocket().serverSends('not json');
    lastSocket().serverSends(JSON.stringify({ ...welcome, type: 'MOON' }));
    // A float price breaks the contract: it must never reach the app.
    lastSocket().serverSends(
      JSON.stringify({
        ...welcome,
        type: 'PRICE_UPDATE',
        payload: { symbol: 'BTCUSDT', price: 90000.1, bid: '1', ask: '1' },
      }),
    );

    expect(events).toEqual([welcome]);
    expect(invalid).toEqual(['INVALID_JSON', 'UNSUPPORTED_TYPE', 'INVALID_MESSAGE']);
    warn.mockRestore();
  });

  it('stops notifying after unsubscribe', () => {
    const client = new WsClient('ws://test/ws', Fake);
    const listener = vi.fn();
    const unsubscribe = client.onEvent(listener);
    client.connect();
    lastSocket().serverAccepts();

    unsubscribe();
    lastSocket().serverSends(JSON.stringify(welcome));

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
