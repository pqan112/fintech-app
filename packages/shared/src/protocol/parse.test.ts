import { describe, expect, it } from 'vitest';
import { parseClientCommand, parseServerEvent } from './parse.js';

const frame = (value: unknown) => JSON.stringify(value);
const ORDER = {
  id: '6f1c2b8e-0000-4000-8000-000000000001',
  symbol: 'BTCUSDT',
  side: 'BUY',
  price: '90000.5',
  quantity: '0.25',
  filledQuantity: '0.1',
  status: 'PARTIALLY_FILLED',
  version: 2,
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-01T10:00:01.000Z',
};
const MARKET_TYPES = ['PRICE_UPDATE', 'TRADE_CREATED', 'ORDER_BOOK_UPDATE'];
/** Market data goes on its symbol's stream, everything else on "control" (Lesson 05). */
const envelope = (type: string, payload: unknown) => ({
  type,
  stream: MARKET_TYPES.includes(type)
    ? `market:${(payload as { symbol?: string }).symbol ?? 'BTCUSDT'}`
    : 'control',
  seq: 1,
  timestamp: '2026-12-01T10:00:00.000Z',
  payload,
});

describe('parseServerEvent', () => {
  it('accepts a valid PRICE_UPDATE and narrows the payload type', () => {
    const result = parseServerEvent(
      frame(
        envelope('PRICE_UPDATE', {
          symbol: 'BTCUSDT',
          price: '90001.23',
          bid: '90001.20',
          ask: '90001.26',
        }),
      ),
    );
    expect(result.ok).toBe(true);
    if (result.ok && result.value.type === 'PRICE_UPDATE') {
      // Compiles only because the union is narrowed by `type`.
      expect(result.value.payload.price).toBe('90001.23');
    }
  });

  it('accepts every event type the server sends', () => {
    const samples = [
      envelope('WELCOME', {
        clientId: 'c1',
        serverTime: '2026-12-01T10:00:00.000Z',
        epoch: 'e1',
      }),
      envelope('SERVER_TIME', { serverTime: '2026-12-01T10:00:00.000Z' }),
      envelope('SUBSCRIBED', { requestId: 'r1', subscriptions: ['BTCUSDT'] }),
      envelope('UNSUBSCRIBED', { requestId: 'r2', subscriptions: [] }),
      envelope('ECHO', { requestId: 'r3', text: 'hi' }),
      envelope('TRADE_CREATED', {
        tradeId: 't1',
        symbol: 'ETHUSDT',
        price: '3000.10',
        quantity: '0.5',
        side: 'SELL',
      }),
      envelope('ORDER_BOOK_UPDATE', {
        symbol: 'SOLUSDT',
        bids: [{ price: '150.00', quantity: '3.25' }],
        asks: [{ price: '150.02', quantity: '1.10' }],
      }),
      envelope('SIMULATOR_STATUS', { rate: 100 }),
      envelope('SIMULATOR_STATUS', { rate: 1000, requestId: 'r4' }),
      envelope('ERROR', { code: 'INVALID_JSON', message: 'bad' }),
      envelope('PONG', { requestId: 'r5' }),
      envelope('REPLAY_COMPLETE', { requestId: 'r6', symbol: 'BTCUSDT', fromSeq: 5, toSeq: 9 }),
      envelope('REPLAY_COMPLETE', { requestId: 'r7', symbol: 'BTCUSDT', fromSeq: 1, toSeq: 0 }),
      envelope('REPLAY_UNAVAILABLE', {
        requestId: 'r8',
        symbol: 'SOLUSDT',
        oldestSeq: 1001,
        lastSeq: 3000,
      }),
      { ...envelope('ORDER_UPDATED', ORDER), stream: 'orders' },
    ];
    for (const sample of samples) expect(parseServerEvent(frame(sample)).ok).toBe(true);
  });

  it('rejects an event on the wrong stream (Lesson 05)', () => {
    const price = envelope('PRICE_UPDATE', {
      symbol: 'BTCUSDT',
      price: '1',
      bid: '1',
      ask: '1',
    });
    expect(parseServerEvent(frame({ ...price, stream: 'control' })).ok).toBe(false);
    expect(parseServerEvent(frame({ ...price, stream: 'market:DOGEUSDT' })).ok).toBe(false);
    const pong = envelope('PONG', { requestId: 'r1' });
    expect(parseServerEvent(frame({ ...pong, stream: 'market:BTCUSDT' })).ok).toBe(false);
    const noStream: Partial<typeof pong> = { ...pong };
    delete noStream.stream;
    expect(parseServerEvent(frame(noStream)).ok).toBe(false);
    // Lesson 06: an order change must be on "orders", nowhere else.
    expect(parseServerEvent(frame(envelope('ORDER_UPDATED', ORDER))).ok).toBe(false);
  });

  it('rejects a price sent as a JSON number (float)', () => {
    const result = parseServerEvent(
      frame(envelope('PRICE_UPDATE', { symbol: 'BTCUSDT', price: 90001.23, bid: '1', ask: '1' })),
    );
    expect(result).toMatchObject({ ok: false, error: { code: 'INVALID_MESSAGE' } });
  });

  it.each(['-1', '1e5', '01.5', '1.', ' 1', 'NaN'])('rejects malformed decimal "%s"', (price) => {
    const result = parseServerEvent(
      frame(envelope('PRICE_UPDATE', { symbol: 'BTCUSDT', price, bid: '1', ask: '1' })),
    );
    expect(result.ok).toBe(false);
  });

  it('rejects an order book level with a float quantity', () => {
    const result = parseServerEvent(
      frame(
        envelope('ORDER_BOOK_UPDATE', {
          symbol: 'BTCUSDT',
          bids: [{ price: '90000.00', quantity: 0.5 }],
          asks: [],
        }),
      ),
    );
    expect(result.ok).toBe(false);
  });

  it('rejects an unknown symbol', () => {
    const result = parseServerEvent(
      frame(envelope('PRICE_UPDATE', { symbol: 'DOGEUSDT', price: '1', bid: '1', ask: '1' })),
    );
    expect(result.ok).toBe(false);
  });

  it('rejects a missing or invalid envelope field', () => {
    const base = envelope('SERVER_TIME', { serverTime: '2026-12-01T10:00:00.000Z' });
    expect(parseServerEvent(frame({ ...base, seq: 0 })).ok).toBe(false);
    expect(parseServerEvent(frame({ ...base, seq: 1.5 })).ok).toBe(false);
    expect(parseServerEvent(frame({ ...base, timestamp: 'yesterday' })).ok).toBe(false);
    const noSeq: Partial<typeof base> = { ...base };
    delete noSeq.seq;
    expect(parseServerEvent(frame(noSeq)).ok).toBe(false);
  });

  it('reports INVALID_JSON for a non-JSON frame', () => {
    expect(parseServerEvent('not json')).toEqual({
      ok: false,
      error: { code: 'INVALID_JSON', message: 'Frame is not valid JSON' },
    });
  });

  it('reports UNSUPPORTED_TYPE for an unknown type', () => {
    expect(parseServerEvent(frame(envelope('MOON', {})))).toMatchObject({
      ok: false,
      error: { code: 'UNSUPPORTED_TYPE', message: 'Unsupported type "MOON"' },
    });
  });

  it('strips unknown payload fields (forward compatible)', () => {
    const result = parseServerEvent(
      frame(envelope('SERVER_TIME', { serverTime: '2026-12-01T10:00:00.000Z', extra: 1 })),
    );
    expect(result.ok && result.value.payload).toEqual({ serverTime: '2026-12-01T10:00:00.000Z' });
  });
});

describe('parseClientCommand', () => {
  it('accepts a valid SUBSCRIBE', () => {
    const result = parseClientCommand(
      frame({ type: 'SUBSCRIBE', requestId: 'r1', payload: { symbols: ['BTCUSDT', 'SOLUSDT'] } }),
    );
    expect(result).toEqual({
      ok: true,
      value: { type: 'SUBSCRIBE', requestId: 'r1', payload: { symbols: ['BTCUSDT', 'SOLUSDT'] } },
    });
  });

  it('rejects an empty symbol list and keeps the requestId in the error', () => {
    const result = parseClientCommand(
      frame({ type: 'SUBSCRIBE', requestId: 'r9', payload: { symbols: [] } }),
    );
    expect(result).toMatchObject({
      ok: false,
      error: { code: 'INVALID_MESSAGE', requestId: 'r9' },
    });
  });

  it('accepts SET_RATE only for one of MARKET_RATES', () => {
    const setRate = (rate: unknown) =>
      parseClientCommand(frame({ type: 'SET_RATE', requestId: 'r5', payload: { rate } }));
    expect(setRate(500)).toEqual({
      ok: true,
      value: { type: 'SET_RATE', requestId: 'r5', payload: { rate: 500 } },
    });
    for (const bad of [7, 0, -1, 1e9, '100', null]) {
      expect(setRate(bad)).toMatchObject({
        ok: false,
        error: { code: 'INVALID_MESSAGE', requestId: 'r5' },
      });
    }
  });

  it('accepts the Lesson 04 heartbeat and debug commands', () => {
    for (const type of ['PING', 'DEBUG_DROP_CONNECTION']) {
      expect(parseClientCommand(frame({ type, requestId: 'r1', payload: {} }))).toEqual({
        ok: true,
        value: { type, requestId: 'r1', payload: {} },
      });
    }
  });

  it('accepts RESYNC only with a positive integer fromSeq (Lesson 05)', () => {
    const resync = (fromSeq: unknown) =>
      parseClientCommand(
        frame({ type: 'RESYNC', requestId: 'rs', payload: { symbol: 'ETHUSDT', fromSeq } }),
      );
    expect(resync(103)).toEqual({
      ok: true,
      value: { type: 'RESYNC', requestId: 'rs', payload: { symbol: 'ETHUSDT', fromSeq: 103 } },
    });
    for (const bad of [0, -1, 1.5, '103', null]) expect(resync(bad).ok).toBe(false);
  });

  it('rejects a PONG without requestId (the client could not match it to its PING)', () => {
    expect(parseServerEvent(frame(envelope('PONG', {}))).ok).toBe(false);
  });

  it('rejects a command without requestId', () => {
    const result = parseClientCommand(frame({ type: 'ECHO', payload: { text: 'hi' } }));
    expect(result).toMatchObject({ ok: false, error: { code: 'INVALID_MESSAGE' } });
  });

  it('reports UNSUPPORTED_TYPE for a server-only type sent by a client', () => {
    const result = parseClientCommand(
      frame({ type: 'PRICE_UPDATE', requestId: 'r1', payload: {} }),
    );
    expect(result).toMatchObject({
      ok: false,
      error: { code: 'UNSUPPORTED_TYPE', requestId: 'r1' },
    });
  });

  it('treats JSON that is not an object as INVALID_MESSAGE', () => {
    expect(parseClientCommand('42')).toMatchObject({
      ok: false,
      error: { code: 'INVALID_MESSAGE' },
    });
    expect(parseClientCommand('null')).toMatchObject({
      ok: false,
      error: { code: 'INVALID_MESSAGE' },
    });
  });
});
