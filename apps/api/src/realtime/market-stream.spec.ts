import { parseServerEvent, type ServerEvent } from '@fintech/shared';
import { describe, expect, it } from 'vitest';
import type { MarketEvent } from '../market/market-data-provider.js';
import { MarketStream } from './market-stream.js';

const price = (p: string): MarketEvent => ({
  type: 'PRICE_UPDATE',
  payload: { symbol: 'BTCUSDT', price: p, bid: p, ask: p },
});
const trade = (id: string): MarketEvent => ({
  type: 'TRADE_CREATED',
  payload: { tradeId: id, symbol: 'BTCUSDT', price: '1.00', quantity: '1', side: 'BUY' },
});

/** Socket.IO encodes the object; the client validates the decoded value. Same check here. */
function parse(frame: unknown): ServerEvent {
  const result = parseServerEvent(frame);
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
}

function streamWith(count: number, capacity = 5) {
  const stream = new MarketStream('BTCUSDT', capacity, () => new Date('2026-12-01T10:00:00Z'));
  const frames = Array.from({ length: count }, (_, i) => stream.append(price(`${i + 1}.00`)));
  return { stream, frames };
}

describe('MarketStream (Lesson 05)', () => {
  it('numbers frames 1, 2, 3 on stream market:<SYMBOL>, in a valid envelope', () => {
    const { frames } = streamWith(3);
    const events = frames.map(parse);
    expect(events.map((e) => e.seq)).toEqual([1, 2, 3]);
    expect(events.every((e) => e.stream === 'market:BTCUSDT')).toBe(true);
  });

  it('replays the exact same frames from a seq still in the buffer', () => {
    const { stream, frames } = streamWith(4);
    expect(stream.replayFrom(2)).toEqual(frames.slice(1));
    expect(stream.replayFrom(1)).toEqual(frames);
  });

  it('replays nothing when the client is already up to date', () => {
    const { stream } = streamWith(4);
    expect(stream.replayFrom(5)).toEqual([]);
  });

  it('refuses a replay once the frames were overwritten', () => {
    const { stream } = streamWith(8, 5); // buffer holds 4..8
    expect(stream.oldestSeq).toBe(4);
    expect(stream.replayFrom(3)).toBeNull();
    expect(stream.replayFrom(4)).toHaveLength(5);
  });

  it('refuses a replay from a seq it never produced (another epoch)', () => {
    const { stream } = streamWith(3);
    expect(stream.replayFrom(500)).toBeNull();
  });

  it('snapshots the latest quote and book, with the seq they are valid up to', () => {
    const stream = new MarketStream('BTCUSDT', 5);
    expect(stream.snapshot()).toEqual({ seq: 0, quote: null, book: null });
    stream.append(price('1.00'));
    stream.append(trade('t1'));
    stream.append(price('2.00'));
    expect(stream.snapshot()).toEqual({
      seq: 3,
      quote: { symbol: 'BTCUSDT', price: '2.00', bid: '2.00', ask: '2.00' },
      book: null,
    });
  });
});
