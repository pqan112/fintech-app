import { describe, expect, it } from 'vitest';
import { parseCommand, parseCommandAck, parseServerEvent } from './parse.js';

/** Socket.IO hands us decoded values, so "a frame" is just the object itself. */
const frame = (value: unknown) => value;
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
      envelope('ERROR', { code: 'RATE_LIMITED', message: 'slow down' }),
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
    const time = envelope('SERVER_TIME', { serverTime: '2026-12-01T10:00:00.000Z' });
    expect(parseServerEvent(frame({ ...time, stream: 'market:BTCUSDT' })).ok).toBe(false);
    const noStream: Partial<typeof time> = { ...time };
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

  it('treats a value that is not an object as INVALID_MESSAGE', () => {
    expect(parseServerEvent('not an object')).toMatchObject({
      ok: false,
      error: { code: 'INVALID_MESSAGE' },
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

describe('parseCommand (Socket.IO: event name = type, first argument = payload)', () => {
  it('accepts a valid SUBSCRIBE', () => {
    expect(parseCommand('SUBSCRIBE', { symbols: ['BTCUSDT', 'SOLUSDT'] })).toEqual({
      ok: true,
      value: { type: 'SUBSCRIBE', payload: { symbols: ['BTCUSDT', 'SOLUSDT'] } },
    });
  });

  it('rejects an empty symbol list', () => {
    expect(parseCommand('SUBSCRIBE', { symbols: [] })).toMatchObject({
      ok: false,
      error: { code: 'INVALID_MESSAGE' },
    });
  });

  it('accepts SET_RATE only for one of MARKET_RATES', () => {
    expect(parseCommand('SET_RATE', { rate: 500 })).toEqual({
      ok: true,
      value: { type: 'SET_RATE', payload: { rate: 500 } },
    });
    for (const bad of [7, 0, -1, 1e9, '100', null]) {
      expect(parseCommand('SET_RATE', { rate: bad })).toMatchObject({
        ok: false,
        error: { code: 'INVALID_MESSAGE' },
      });
    }
  });

  it('accepts RESYNC only with a positive integer fromSeq (Lesson 05)', () => {
    expect(parseCommand('RESYNC', { symbol: 'ETHUSDT', fromSeq: 103 }).ok).toBe(true);
    for (const bad of [0, -1, 1.5, '103', null]) {
      expect(parseCommand('RESYNC', { symbol: 'ETHUSDT', fromSeq: bad }).ok).toBe(false);
    }
  });

  it('reports UNSUPPORTED_TYPE for an unknown or server-only event name', () => {
    for (const type of ['BUY_EVERYTHING', 'PRICE_UPDATE', 'toString', '__proto__']) {
      expect(parseCommand(type, {})).toMatchObject({
        ok: false,
        error: { code: 'UNSUPPORTED_TYPE' },
      });
    }
  });

  it('treats a payload that is not an object as INVALID_MESSAGE', () => {
    expect(parseCommand('ECHO', 42)).toMatchObject({
      ok: false,
      error: { code: 'INVALID_MESSAGE' },
    });
    expect(parseCommand('PING', null)).toMatchObject({
      ok: false,
      error: { code: 'INVALID_MESSAGE' },
    });
  });
});

describe('parseCommandAck (the client validates the server answer too)', () => {
  it('accepts both RESYNC outcomes', () => {
    const replayed = { status: 'replayed', symbol: 'BTCUSDT', fromSeq: 5, toSeq: 9 };
    const unavailable = {
      status: 'unavailable',
      symbol: 'SOLUSDT',
      oldestSeq: 1001,
      lastSeq: 3000,
    };
    expect(parseCommandAck('RESYNC', { ok: true, data: replayed })).toEqual({
      ok: true,
      value: { ok: true, data: replayed },
    });
    expect(parseCommandAck('RESYNC', { ok: true, data: unavailable }).ok).toBe(true);
  });

  it('accepts an error ack', () => {
    const ack = { ok: false, error: { code: 'RATE_LIMITED', message: 'slow down' } };
    expect(parseCommandAck('ECHO', ack)).toEqual({ ok: true, value: ack });
  });

  it('rejects a reply that does not match the command', () => {
    expect(
      parseCommandAck('SUBSCRIBE', { ok: true, data: { subscriptions: ['DOGEUSDT'] } }).ok,
    ).toBe(false);
    expect(parseCommandAck('PING', { ok: true, data: {} }).ok).toBe(false);
    expect(parseCommandAck('ECHO', undefined).ok).toBe(false);
  });
});
