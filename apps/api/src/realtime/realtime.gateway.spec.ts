import { MarketSnapshotResponseSchema, type ServerEvent } from '@fintech/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { eventually, startTestApp } from './testing/io-test-app.js';

/**
 * Integration test: real Nest app, real Socket.IO handshake, real packets.
 * Commands go out with emitWithAck and their answer comes back in the ack.
 */
describe('RealtimeGateway (Socket.IO)', () => {
  let t: Awaited<ReturnType<typeof startTestApp>>;
  beforeEach(async () => {
    t = await startTestApp();
  });
  afterEach(async () => {
    await t.close();
  });

  it('sends WELCOME in the { type, seq, timestamp, payload } envelope', async () => {
    const { next } = await t.connect();
    const welcome = await next('WELCOME');
    expect(welcome.seq).toBe(1);
    expect(welcome.payload.clientId).toEqual(expect.any(String));
    expect(Number.isNaN(Date.parse(welcome.timestamp))).toBe(false);
  });

  it('gives each connection its own id', async () => {
    const a = await t.connect();
    const b = await t.connect();
    const [wa, wb] = await Promise.all([a.next('WELCOME'), b.next('WELCOME')]);
    expect(wa.payload.clientId).not.toBe(wb.payload.clientId);
  });

  it('answers ECHO through the ack (no requestId needed)', async () => {
    const { command } = await t.connect();
    expect(await command('ECHO', { text: 'hello' })).toEqual({ ok: true, data: { text: 'hello' } });
  });

  it('pushes SERVER_TIME without the client asking', async () => {
    const { next } = await t.connect();
    const tick = await next('SERVER_TIME');
    expect(Number.isNaN(Date.parse(tick.payload.serverTime))).toBe(false);
  });

  it('answers UNSUPPORTED_TYPE for an unknown event name, and stays connected', async () => {
    const { socket, command } = await t.connect();
    const raw: unknown = await socket.timeout(2000).emitWithAck('BUY_EVERYTHING', {});
    expect(raw).toMatchObject({ ok: false, error: { code: 'UNSUPPORTED_TYPE' } });
    expect((await command('ECHO', { text: 'still here' })).ok).toBe(true);
  });

  it('answers INVALID_MESSAGE for a bad payload', async () => {
    const { socket } = await t.connect();
    const raw: unknown = await socket
      .timeout(2000)
      .emitWithAck('SUBSCRIBE', { symbols: ['DOGEUSDT'] });
    expect(raw).toMatchObject({ ok: false, error: { code: 'INVALID_MESSAGE' } });
  });

  it('a command sent without an ack gets a pushed ERROR (its answer would be lost)', async () => {
    const { socket, next } = await t.connect();
    socket.emit('ECHO', { text: 'fire and forget' });
    expect((await next('ERROR')).payload.code).toBe('INVALID_MESSAGE');
  });

  it('tells a new client the current simulator rate', async () => {
    const { next } = await t.connect();
    expect((await next('SIMULATOR_STATUS')).payload).toEqual({ rate: 10 });
  });

  it('SET_RATE answers in the ack and notifies every client', async () => {
    const a = await t.connect();
    const b = await t.connect();
    await Promise.all([a.next('SIMULATOR_STATUS'), b.next('SIMULATOR_STATUS')]);

    expect(await a.command('SET_RATE', { rate: 500 })).toEqual({ ok: true, data: { rate: 500 } });
    const [forA, forB] = await Promise.all([
      a.next('SIMULATOR_STATUS'),
      b.next('SIMULATOR_STATUS'),
    ]);
    expect(forA.payload).toEqual({ rate: 500 });
    expect(forB.payload).toEqual({ rate: 500 });

    const c = await t.connect();
    expect((await c.next('SIMULATOR_STATUS')).payload).toEqual({ rate: 500 });
  });

  it('rejects SET_RATE with a rate outside MARKET_RATES', async () => {
    const { socket } = await t.connect();
    const raw: unknown = await socket.timeout(2000).emitWithAck('SET_RATE', { rate: 7 });
    expect(raw).toMatchObject({ ok: false, error: { code: 'INVALID_MESSAGE' } });
  });

  it('streams market events only for subscribed symbols (rooms), until unsubscribed', async () => {
    const { command, next, all } = await t.connect();
    await command('SET_RATE', { rate: 1000 }); // fast, so the test does not wait
    expect(await command('SUBSCRIBE', { symbols: ['ETHUSDT'] })).toEqual({
      ok: true,
      data: { subscriptions: ['ETHUSDT'] },
    });

    const price = await next('PRICE_UPDATE');
    expect(price.payload.symbol).toBe('ETHUSDT');
    expect(price.payload.price).toMatch(/^\d+\.\d{2}$/);
    expect((await next('TRADE_CREATED')).payload.symbol).toBe('ETHUSDT');
    const book = await next('ORDER_BOOK_UPDATE');
    expect(book.payload.bids.length).toBeGreaterThan(0);

    // Only ETHUSDT ever arrived, although the engine generates all three symbols.
    const symbols = new Set(
      all.flatMap((e) =>
        e.type === 'PRICE_UPDATE' || e.type === 'TRADE_CREATED' || e.type === 'ORDER_BOOK_UPDATE'
          ? [e.payload.symbol]
          : [],
      ),
    );
    expect([...symbols]).toEqual(['ETHUSDT']);

    const unack = await command('UNSUBSCRIBE', { symbols: ['ETHUSDT'] });
    expect(unack).toEqual({ ok: true, data: { subscriptions: [] } });
    const countAtAck = all.filter((e) => e.stream !== 'control').length;
    // Negative proof (Lesson 15): a fixed wait is right when proving NOTHING arrives.
    await new Promise((r) => setTimeout(r, 300)); // several engine ticks
    expect(all.filter((e) => e.stream !== 'control').length).toBe(countAtAck);
  }, 5000);

  it('answers PING with the server time (RTT in the debug panel)', async () => {
    const ack = await (await t.connect()).command('PING', {});
    expect(ack.ok && Number.isNaN(Date.parse(ack.data.serverTime))).toBe(false);
  });

  it('DEBUG_DROP_CONNECTION closes the transport: the client sees "transport close"', async () => {
    const { command, disconnected } = await t.connect();
    expect(await command('DEBUG_DROP_CONNECTION', {})).toEqual({ ok: true, data: {} });
    // "transport close" is the reason Socket.IO's client reconnects after (it is off in tests).
    expect(await disconnected).toBe('transport close');
  });

  it('numbers control frames with seq 1, 2, 3, ... per connection', async () => {
    const { next, all, command } = await t.connect();
    await next('WELCOME');
    await command('SET_RATE', { rate: 100 }); // pushes a SIMULATOR_STATUS
    await next('SIMULATOR_STATUS', (e) => e.payload.rate === 100);
    const seqs = all.filter((e) => e.stream === 'control').map((e) => e.seq);
    expect(seqs).toEqual(seqs.map((_, i) => i + 1));
  });

  describe('Lesson 05: market streams, replay', () => {
    /** Subscribes at 1000 msg/s and waits for `count` frames of market:<symbol>. */
    async function subscribed(symbol: 'BTCUSDT' | 'ETHUSDT', count: number) {
      const client = await t.connect();
      await client.command('SET_RATE', { rate: 1000 });
      await client.command('SUBSCRIBE', { symbols: [symbol] });
      while (client.all.filter((e) => e.stream === `market:${symbol}`).length < count) {
        await client.next('PRICE_UPDATE');
      }
      return client;
    }

    it('WELCOME carries the server epoch, the same for every client', async () => {
      const a = await t.connect();
      const b = await t.connect();
      const [wa, wb] = await Promise.all([a.next('WELCOME'), b.next('WELCOME')]);
      expect(wa.payload.epoch).toEqual(expect.any(String));
      expect(wa.payload.epoch).toBe(wb.payload.epoch);
    });

    it('numbers market frames per symbol stream, without holes', async () => {
      const { all } = await subscribed('ETHUSDT', 10);
      const seqs = all.filter((e) => e.stream === 'market:ETHUSDT').map((e) => e.seq);
      expect(seqs).toEqual(seqs.map((_, i) => seqs[0]! + i));
    }, 5000);

    it('gives the same event the same seq on every connection (global stream seq)', async () => {
      const a = await subscribed('BTCUSDT', 1);
      const b = await subscribed('BTCUSDT', 1);
      const key = (e: ServerEvent) => `${e.seq}|${e.type}|${JSON.stringify(e.payload)}`;
      const btc = (all: ServerEvent[]) => all.filter((e) => e.stream === 'market:BTCUSDT').map(key);
      // Lesson 15: wait until both saw a common frame, instead of a fixed 200 ms.
      await eventually(() => {
        const inB = new Set(btc(b.all));
        expect(btc(a.all).filter((k) => inB.has(k)).length).toBeGreaterThan(0);
      });
    }, 5000);

    it('RESYNC re-sends the frames (same seq, same content) BEFORE the ack resolves', async () => {
      const { command, all } = await subscribed('ETHUSDT', 5);
      const firstSeq = all.find((e) => e.stream === 'market:ETHUSDT')!.seq;

      const ack = await command('RESYNC', { symbol: 'ETHUSDT', fromSeq: firstSeq });
      if (!ack.ok || ack.data.status !== 'replayed') throw new Error('expected a replay');
      expect(ack.data).toMatchObject({ symbol: 'ETHUSDT', fromSeq: firstSeq });

      // Socket.IO keeps packet order on one socket: every replayed frame is already in `all`.
      for (let seq = firstSeq; seq <= ack.data.toSeq; seq++) {
        const copies = all.filter((e) => e.stream === 'market:ETHUSDT' && e.seq === seq);
        expect(copies.length).toBeGreaterThanOrEqual(2); // live + replayed
        expect(copies[1]).toEqual(copies[0]);
      }
    }, 5000);

    it('RESYNC outside the buffer answers "unavailable" (Lesson 06: client fetches REST)', async () => {
      const { command } = await subscribed('ETHUSDT', 5);
      const ack = await command('RESYNC', { symbol: 'ETHUSDT', fromSeq: 10_000_000 });
      if (!ack.ok || ack.data.status !== 'unavailable') throw new Error('expected unavailable');
      expect(ack.data.lastSeq).toBeGreaterThanOrEqual(5);
      expect(ack.data.oldestSeq).toBeLessThanOrEqual(ack.data.lastSeq);
    }, 5000);
  });

  describe('Lesson 06: REST market snapshot', () => {
    it('GET /market/snapshot returns the state, the seq it is valid up to, and the epoch', async () => {
      const client = await t.connect();
      const welcome = await client.next('WELCOME');
      await client.command('SET_RATE', { rate: 1000 });
      await client.command('SUBSCRIBE', { symbols: ['SOLUSDT'] });
      await client.next('PRICE_UPDATE', (e) => e.payload.symbol === 'SOLUSDT');

      const res = await fetch(`${t.http}/market/snapshot?symbol=SOLUSDT`);
      expect(res.status).toBe(200);
      const snapshot = MarketSnapshotResponseSchema.parse(await res.json());
      expect(snapshot.epoch).toBe(welcome.payload.epoch);
      expect(snapshot.quote?.symbol).toBe('SOLUSDT');

      const later = await client.next(
        'PRICE_UPDATE',
        (e) => e.payload.symbol === 'SOLUSDT' && e.seq > snapshot.seq,
      );
      expect(later.seq).toBeGreaterThan(snapshot.seq);
    }, 5000);

    it('rejects an unknown symbol with 400', async () => {
      expect((await fetch(`${t.http}/market/snapshot?symbol=DOGEUSDT`)).status).toBe(400);
      expect((await fetch(`${t.http}/market/snapshot`)).status).toBe(400);
    });
  });
});
