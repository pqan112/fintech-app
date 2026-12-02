import type { MarketSymbol, PriceUpdate, TradeCreated } from '@fintech/shared';
import { describe, expect, it } from 'vitest';
import { createSchedule } from './flush-scheduler';
import { fakeFrames } from './testing/fake-frames';
import { MarketBatcher, type MarketBatch } from './market-batcher';

const quote = (symbol: MarketSymbol, price: string): PriceUpdate => ({
  symbol,
  price,
  bid: price,
  ask: price,
});
let tradeId = 0;
const trade = (symbol: MarketSymbol): TradeCreated => ({
  tradeId: `t${++tradeId}`,
  symbol,
  price: '1.00',
  quantity: '1',
  side: 'BUY',
});

function setup(mode: 'frame' | 'immediate' = 'frame', maxTradesPerSymbol = 20) {
  const frames = fakeFrames();
  const batches: MarketBatch[] = [];
  const batcher = new MarketBatcher((b) => batches.push(b), createSchedule(mode, frames.api), {
    maxTradesPerSymbol,
  });
  return { batcher, batches, frames };
}

describe('MarketBatcher (Lesson 09)', () => {
  it('coalesces quotes: 4 BTC prices in one frame → one write of the last', () => {
    const { batcher, batches, frames } = setup();
    const results = ['90000', '90001', '90002', '90003'].map((p) =>
      batcher.add({ kind: 'quote', payload: quote('BTCUSDT', p) }),
    );
    expect(results).toEqual(['queued', 'coalesced', 'coalesced', 'coalesced']);
    expect(batches).toHaveLength(0); // nothing written before the frame

    frames.runFrame();
    expect(batches).toHaveLength(1);
    expect(batches[0]!.quotes).toEqual([quote('BTCUSDT', '90003')]);
  });

  it('keeps one entry per symbol: BTC and ETH both survive', () => {
    const { batcher, batches, frames } = setup();
    batcher.add({ kind: 'quote', payload: quote('BTCUSDT', '1') });
    batcher.add({ kind: 'quote', payload: quote('ETHUSDT', '2') });
    batcher.add({ kind: 'quote', payload: quote('BTCUSDT', '3') });
    frames.runFrame();
    expect(batches[0]!.quotes.map((q) => q.price).sort()).toEqual(['2', '3']);
  });

  it('batches trades without merging them, in arrival order', () => {
    const { batcher, batches, frames } = setup();
    const a = trade('BTCUSDT');
    const b = trade('ETHUSDT');
    const c = trade('BTCUSDT');
    for (const t of [a, b, c]) expect(batcher.add({ kind: 'trade', payload: t })).toBe('queued');
    frames.runFrame();
    expect(batches[0]!.trades).toEqual([a, b, c]);
  });

  it('trims the oldest trades of a symbol beyond the limit (bounded batch)', () => {
    const { batcher, batches, frames } = setup('frame', 2);
    const [t1, t2, t3] = [trade('SOLUSDT'), trade('SOLUSDT'), trade('SOLUSDT')];
    const eth = trade('ETHUSDT');
    batcher.add({ kind: 'trade', payload: t1! });
    batcher.add({ kind: 'trade', payload: eth });
    batcher.add({ kind: 'trade', payload: t2! });
    expect(batcher.add({ kind: 'trade', payload: t3! })).toBe('trimmed');
    expect(batcher.pending).toBe(3);
    frames.runFrame();
    expect(batches[0]!.trades).toEqual([eth, t2, t3]);
  });

  it('stays bounded while no frame runs (hidden tab)', () => {
    const { batcher } = setup('frame', 20);
    for (let i = 0; i < 10_000; i++) {
      batcher.add({ kind: 'quote', payload: quote('BTCUSDT', String(i)) });
      batcher.add({ kind: 'trade', payload: trade('BTCUSDT') });
    }
    expect(batcher.pending).toBe(1 + 20);
  });

  it('schedules ONE flush per batch, and none for an empty batch', () => {
    const { batcher, batches, frames } = setup();
    batcher.add({ kind: 'quote', payload: quote('BTCUSDT', '1') });
    batcher.add({ kind: 'quote', payload: quote('ETHUSDT', '1') });
    expect(frames.pending()).toBe(1);
    frames.runFrame();
    frames.runFrame();
    expect(batches).toHaveLength(1);
    expect(frames.pending()).toBe(0);
  });

  it('immediate mode writes every update (the old behaviour)', () => {
    const { batcher, batches } = setup('immediate');
    batcher.add({ kind: 'quote', payload: quote('BTCUSDT', '1') });
    batcher.add({ kind: 'quote', payload: quote('BTCUSDT', '2') });
    expect(batches).toHaveLength(2);
  });

  it('flushNow() writes the pending batch and cancels the scheduled flush', () => {
    const { batcher, batches, frames } = setup();
    batcher.add({ kind: 'quote', payload: quote('BTCUSDT', '1') });
    batcher.flushNow();
    expect(batches).toHaveLength(1);
    expect(frames.pending()).toBe(0);
  });

  it('setSchedule() flushes what was queued under the old mode', () => {
    const { batcher, batches } = setup();
    batcher.add({ kind: 'quote', payload: quote('BTCUSDT', '1') });
    batcher.setSchedule(null);
    expect(batches).toHaveLength(1);
  });

  it('dispose() cancels the scheduled flush and drops the batch', () => {
    const { batcher, batches, frames } = setup();
    batcher.add({ kind: 'quote', payload: quote('BTCUSDT', '1') });
    batcher.dispose();
    frames.runFrame();
    expect(batches).toHaveLength(0);
    expect(batcher.pending).toBe(0);
  });
});
