import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  MarketSnapshotResponseSchema,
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
  /** Lesson 06: same server, REST side (no 'api' prefix here: main.ts adds it). */
  let http: string;
  const sockets: WebSocket[] = [];

  beforeEach(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [RealtimeModule] }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    app.useWebSocketAdapter(createWsAdapter(app));
    await app.listen(0); // port 0: the OS picks a free port
    const { port } = app.getHttpServer().address() as AddressInfo;
    url = `ws://127.0.0.1:${port}/ws`;
    http = `http://127.0.0.1:${port}`;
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
    // (Position in arrival order, not seq: market seq and control seq are different counters.)
    await new Promise((r) => setTimeout(r, 300));
    const after = all.slice(all.indexOf(unack) + 1).filter((e) => e.stream !== 'control');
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

  it('numbers control frames with seq 1, 2, 3, ... per connection', async () => {
    const { send, next, all } = await connect();
    await next('WELCOME');
    send({ type: 'ECHO', requestId: 'a', payload: { text: '1' } });
    send({ type: 'ECHO', requestId: 'b', payload: { text: '2' } });
    await next('ECHO', (e) => e.payload.requestId === 'b');
    const seqs = all.filter((e) => e.stream === 'control').map((e) => e.seq);
    expect(seqs).toEqual(seqs.map((_, i) => i + 1));
  });

  describe('Lesson 05: market streams, replay, snapshot', () => {
    /** Subscribes at 1000 msg/s and waits for `count` frames of market:<symbol>. */
    async function subscribed(symbol: 'BTCUSDT' | 'ETHUSDT', count: number) {
      const client = await connect();
      client.send({ type: 'SET_RATE', requestId: 'fast', payload: { rate: 1000 } });
      client.send({ type: 'SUBSCRIBE', requestId: 'sub', payload: { symbols: [symbol] } });
      await client.next('SUBSCRIBED');
      while (client.all.filter((e) => e.stream === `market:${symbol}`).length < count) {
        await client.next('PRICE_UPDATE');
      }
      return client;
    }

    it('WELCOME carries the server epoch, the same for every client', async () => {
      const a = await connect();
      const b = await connect();
      const [wa, wb] = await Promise.all([a.next('WELCOME'), b.next('WELCOME')]);
      expect(wa.payload.epoch).toEqual(expect.any(String));
      expect(wa.payload.epoch).toBe(wb.payload.epoch);
    });

    it('numbers market frames per symbol stream, without holes', async () => {
      const { all } = await subscribed('ETHUSDT', 10);
      const seqs = all.filter((e) => e.stream === 'market:ETHUSDT').map((e) => e.seq);
      expect(seqs.length).toBeGreaterThanOrEqual(10);
      expect(seqs).toEqual(seqs.map((_, i) => seqs[0]! + i));
    }, 5000);

    it('gives the same event the same seq on every connection (global stream seq)', async () => {
      const a = await subscribed('BTCUSDT', 1);
      const b = await subscribed('BTCUSDT', 1);
      await new Promise((r) => setTimeout(r, 200));
      const key = (e: ServerEvent) => `${e.seq}|${e.type}|${JSON.stringify(e.payload)}`;
      const btc = (all: ServerEvent[]) => all.filter((e) => e.stream === 'market:BTCUSDT').map(key);
      const inB = new Set(btc(b.all));
      const common = btc(a.all).filter((k) => inB.has(k));
      expect(common.length).toBeGreaterThan(0);
    }, 5000);

    it('RESYNC within the buffer re-sends the frames (same seq, same bytes), then REPLAY_COMPLETE', async () => {
      const { send, next, all } = await subscribed('ETHUSDT', 5);
      const firstSeq = all.find((e) => e.stream === 'market:ETHUSDT')!.seq;

      send({
        type: 'RESYNC',
        requestId: 'rs-1',
        payload: { symbol: 'ETHUSDT', fromSeq: firstSeq },
      });
      const done = await next('REPLAY_COMPLETE');
      expect(done.payload).toMatchObject({
        requestId: 'rs-1',
        symbol: 'ETHUSDT',
        fromSeq: firstSeq,
      });

      // Every seq in [firstSeq, toSeq] arrived twice: live, then replayed. Identical copies.
      const upToDone = all.slice(0, all.indexOf(done));
      for (let seq = firstSeq; seq <= done.payload.toSeq; seq++) {
        const copies = upToDone.filter((e) => e.stream === 'market:ETHUSDT' && e.seq === seq);
        expect(copies).toHaveLength(2);
        expect(copies[1]).toEqual(copies[0]);
      }
    }, 5000);

    it('RESYNC outside the buffer answers REPLAY_UNAVAILABLE (Lesson 06: no snapshot over WS)', async () => {
      const { send, next } = await subscribed('ETHUSDT', 5);
      send({
        type: 'RESYNC',
        requestId: 'rs-2',
        payload: { symbol: 'ETHUSDT', fromSeq: 10_000_000 },
      });
      const reply = await next('REPLAY_UNAVAILABLE');
      expect(reply.payload).toMatchObject({ requestId: 'rs-2', symbol: 'ETHUSDT' });
      expect(reply.payload.lastSeq).toBeGreaterThanOrEqual(5);
      expect(reply.payload.oldestSeq).toBeLessThanOrEqual(reply.payload.lastSeq);
    }, 5000);
  });

  describe('Lesson 06: REST market snapshot', () => {
    it('GET /market/snapshot returns the state, the seq it is valid up to, and the epoch', async () => {
      const client = await connect();
      const welcome = await client.next('WELCOME');
      client.send({ type: 'SET_RATE', requestId: 'fast', payload: { rate: 1000 } });
      client.send({ type: 'SUBSCRIBE', requestId: 'sub', payload: { symbols: ['SOLUSDT'] } });
      await client.next('PRICE_UPDATE', (e) => e.payload.symbol === 'SOLUSDT');

      const res = await fetch(`${http}/market/snapshot?symbol=SOLUSDT`);
      expect(res.status).toBe(200);
      const snapshot = MarketSnapshotResponseSchema.parse(await res.json());
      expect(snapshot.epoch).toBe(welcome.payload.epoch);
      expect(snapshot.symbol).toBe('SOLUSDT');
      expect(snapshot.quote?.symbol).toBe('SOLUSDT');

      // The snapshot seq is one the WS stream really uses: frames after it continue at seq + 1.
      const later = await client.next(
        'PRICE_UPDATE',
        (e) => e.payload.symbol === 'SOLUSDT' && e.seq > snapshot.seq,
      );
      expect(later.seq).toBeGreaterThan(snapshot.seq);
    }, 5000);

    it('rejects an unknown symbol with 400', async () => {
      const res = await fetch(`${http}/market/snapshot?symbol=DOGEUSDT`);
      expect(res.status).toBe(400);
      const missing = await fetch(`${http}/market/snapshot`);
      expect(missing.status).toBe(400);
    });
  });
});
