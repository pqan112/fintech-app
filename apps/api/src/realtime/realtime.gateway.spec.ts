import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  parseServerEvent,
  type ServerEvent,
  type ServerEventOf,
  type ServerEventType,
} from '@fintech/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RealtimeModule } from './realtime.module.js';
import { createWsAdapter } from './ws-adapter.js';

/**
 * Integration test: real Nest app, real HTTP upgrade, real WebSocket frames.
 * Every frame the server sends is run through the SHARED parser, so these tests
 * also prove the server never emits something the client would reject.
 */
describe('RealtimeGateway', () => {
  let app: INestApplication;
  let url: string;
  const sockets: WebSocket[] = [];

  beforeEach(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [RealtimeModule] }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    app.useWebSocketAdapter(createWsAdapter(app));
    await app.listen(0); // port 0: the OS picks a free port
    const { port } = app.getHttpServer().address() as AddressInfo;
    url = `ws://127.0.0.1:${port}/ws`;
  });

  afterEach(async () => {
    for (const s of sockets.splice(0)) s.close();
    await app.close();
  });

  async function connect() {
    const socket = new WebSocket(url);
    sockets.push(socket);
    const frames: ServerEvent[] = [];
    const all: ServerEvent[] = [];
    const waiters: Array<() => void> = [];
    socket.addEventListener('message', (ev) => {
      const result = parseServerEvent(String(ev.data));
      if (!result.ok) throw new Error(`server sent an invalid frame: ${result.error.message}`);
      frames.push(result.value);
      all.push(result.value);
      waiters.splice(0).forEach((wake) => wake());
    });
    await new Promise<void>((resolve, reject) => {
      socket.addEventListener('open', () => resolve(), { once: true });
      socket.addEventListener('error', () => reject(new Error('connect failed')), { once: true });
    });

    /** Waits for (and removes) the next event of a type; optional extra filter. */
    async function next<T extends ServerEventType>(
      type: T,
      match: (e: ServerEventOf<T>) => boolean = () => true,
    ): Promise<ServerEventOf<T>> {
      for (;;) {
        const index = frames.findIndex((f) => f.type === type && match(f as ServerEventOf<T>));
        if (index !== -1) return frames.splice(index, 1)[0] as ServerEventOf<T>;
        await new Promise<void>((wake) => waiters.push(wake));
      }
    }
    const send = (value: unknown) =>
      socket.send(typeof value === 'string' ? value : JSON.stringify(value));
    return { socket, next, send, all };
  }

  it('sends WELCOME in the { type, seq, timestamp, payload } envelope', async () => {
    const { next } = await connect();
    const welcome = await next('WELCOME');
    expect(welcome.seq).toBe(1);
    expect(welcome.payload.clientId).toEqual(expect.any(String));
    expect(Number.isNaN(Date.parse(welcome.timestamp))).toBe(false);
  });

  it('gives each connection its own id', async () => {
    const a = await connect();
    const b = await connect();
    const [wa, wb] = await Promise.all([a.next('WELCOME'), b.next('WELCOME')]);
    expect(wa.payload.clientId).not.toBe(wb.payload.clientId);
  });

  it('echoes text back with the same requestId', async () => {
    const { send, next } = await connect();
    send({ type: 'ECHO', requestId: 'r-1', payload: { text: 'hello' } });
    const echo = await next('ECHO');
    expect(echo.payload).toEqual({ requestId: 'r-1', text: 'hello' });
  });

  it('pushes SERVER_TIME without the client asking', async () => {
    const { next } = await connect();
    const tick = await next('SERVER_TIME');
    expect(Number.isNaN(Date.parse(tick.payload.serverTime))).toBe(false);
  });

  it('answers ERROR INVALID_JSON to a non-JSON frame and stays connected', async () => {
    const { send, next } = await connect();
    send('this is not json');
    const error = await next('ERROR');
    expect(error.payload.code).toBe('INVALID_JSON');

    send({ type: 'ECHO', requestId: 'r-2', payload: { text: 'still here' } });
    expect((await next('ECHO')).payload.text).toBe('still here');
  });

  it('answers ERROR UNSUPPORTED_TYPE with the requestId', async () => {
    const { send, next } = await connect();
    send({ type: 'BUY_EVERYTHING', requestId: 'r-3', payload: {} });
    const error = await next('ERROR');
    expect(error.payload).toMatchObject({ code: 'UNSUPPORTED_TYPE', requestId: 'r-3' });
  });

  it('answers ERROR INVALID_MESSAGE for a bad payload', async () => {
    const { send, next } = await connect();
    send({ type: 'SUBSCRIBE', requestId: 'r-4', payload: { symbols: ['DOGEUSDT'] } });
    const error = await next('ERROR');
    expect(error.payload).toMatchObject({ code: 'INVALID_MESSAGE', requestId: 'r-4' });
  });

  it('tells a new client the current simulator rate', async () => {
    const { next } = await connect();
    const status = await next('SIMULATOR_STATUS');
    expect(status.payload).toEqual({ rate: 10 });
  });

  it('SET_RATE changes the global rate and notifies every client', async () => {
    const a = await connect();
    const b = await connect();
    await Promise.all([a.next('SIMULATOR_STATUS'), b.next('SIMULATOR_STATUS')]);

    a.send({ type: 'SET_RATE', requestId: 'rate-1', payload: { rate: 500 } });
    const [forA, forB] = await Promise.all([
      a.next('SIMULATOR_STATUS'),
      b.next('SIMULATOR_STATUS'),
    ]);
    // Only the sender's copy carries its requestId (that copy is the reply to its command).
    expect(forA.payload).toEqual({ rate: 500, requestId: 'rate-1' });
    expect(forB.payload).toEqual({ rate: 500 });

    const c = await connect();
    expect((await c.next('SIMULATOR_STATUS')).payload).toEqual({ rate: 500 });
  });

  it('rejects SET_RATE with a rate outside MARKET_RATES', async () => {
    const { send, next } = await connect();
    send({ type: 'SET_RATE', requestId: 'rate-2', payload: { rate: 7 } });
    const error = await next('ERROR');
    expect(error.payload).toMatchObject({ code: 'INVALID_MESSAGE', requestId: 'rate-2' });
  });

  it('streams market events only for subscribed symbols, until unsubscribed', async () => {
    const { send, next, all } = await connect();
    // Fast rate so the test does not wait for a slow random feed.
    send({ type: 'SET_RATE', requestId: 'r-fast', payload: { rate: 1000 } });
    send({ type: 'SUBSCRIBE', requestId: 'r-5', payload: { symbols: ['ETHUSDT'] } });
    const ack = await next('SUBSCRIBED');
    expect(ack.payload).toEqual({ requestId: 'r-5', subscriptions: ['ETHUSDT'] });

    const price = await next('PRICE_UPDATE');
    expect(price.payload.symbol).toBe('ETHUSDT');
    expect(price.payload.price).toMatch(/^\d+\.\d{2}$/);
    expect((await next('TRADE_CREATED')).payload.symbol).toBe('ETHUSDT');
    const book = await next('ORDER_BOOK_UPDATE');
    expect(book.payload.symbol).toBe('ETHUSDT');
    expect(book.payload.bids.length).toBeGreaterThan(0);

    // Only ETHUSDT ever arrived, although the engine generates all three symbols.
    const marketSymbols = new Set(
      all.flatMap((e) =>
        e.type === 'PRICE_UPDATE' || e.type === 'TRADE_CREATED' || e.type === 'ORDER_BOOK_UPDATE'
          ? [e.payload.symbol]
          : [],
      ),
    );
    expect([...marketSymbols]).toEqual(['ETHUSDT']);

    send({ type: 'UNSUBSCRIBE', requestId: 'r-6', payload: { symbols: ['ETHUSDT'] } });
    const unack = await next('UNSUBSCRIBED');
    expect(unack.payload.subscriptions).toEqual([]);

    // Wait several engine ticks: nothing market-related may arrive after the ack.
    await new Promise((r) => setTimeout(r, 300));
    const after = all.filter(
      (e) =>
        e.seq > unack.seq &&
        (e.type === 'PRICE_UPDATE' || e.type === 'TRADE_CREATED' || e.type === 'ORDER_BOOK_UPDATE'),
    );
    expect(after).toEqual([]);
  }, 5000);

  it('answers PING with PONG carrying the same requestId', async () => {
    const { send, next } = await connect();
    send({ type: 'PING', requestId: 'hb-1', payload: {} });
    expect((await next('PONG')).payload).toEqual({ requestId: 'hb-1' });
  });

  it('DEBUG_DROP_CONNECTION kills the socket without a close frame (code 1006)', async () => {
    const { socket, send, next } = await connect();
    await next('WELCOME');
    const closed = new Promise<CloseEvent>((resolve) =>
      socket.addEventListener('close', resolve, { once: true }),
    );
    send({ type: 'DEBUG_DROP_CONNECTION', requestId: 'drop-1', payload: {} });
    const ev = await closed;
    expect(ev.code).toBe(1006);
    expect(ev.wasClean).toBe(false);
  });

  it('numbers frames with seq 1, 2, 3, ... per connection', async () => {
    const { send, next, all } = await connect();
    await next('WELCOME');
    send({ type: 'ECHO', requestId: 'a', payload: { text: '1' } });
    send({ type: 'ECHO', requestId: 'b', payload: { text: '2' } });
    await next('ECHO', (e) => e.payload.requestId === 'b');
    const seqs = all.map((e) => e.seq);
    expect(seqs).toEqual(seqs.map((_, i) => i + 1));
  });
});
