import type { TradeCreated } from '@fintech/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { TAPE_LIMIT, tapeActions, useTradeTapeStore } from './trade-tape-store';

let n = 0;
const trade = (): TradeCreated => ({
  tradeId: `t${++n}`,
  symbol: 'BTCUSDT',
  price: '1.00',
  quantity: '1',
  side: 'BUY',
});

describe('trade tape store (Lesson 10)', () => {
  beforeEach(() => tapeActions.reset());

  it('puts the newest trade first', () => {
    const [a, b, c] = [trade(), trade(), trade()];
    tapeActions.appendTrades([a!, b!]);
    tapeActions.appendTrades([c!]);
    expect(useTradeTapeStore.getState().trades).toEqual([c, b, a]);
  });

  it('keeps old trade objects: memo(TradeRow) sees the same props', () => {
    const a = trade();
    tapeActions.appendTrades([a]);
    tapeActions.appendTrades([trade()]);
    expect(useTradeTapeStore.getState().trades[1]).toBe(a);
  });

  it('caps the tape at TAPE_LIMIT, dropping the oldest', () => {
    const first = trade();
    tapeActions.appendTrades([first]);
    tapeActions.appendTrades(Array.from({ length: TAPE_LIMIT }, trade));
    const trades = useTradeTapeStore.getState().trades;
    expect(trades).toHaveLength(TAPE_LIMIT);
    expect(trades).not.toContain(first);
  });

  it('an empty batch does not notify', () => {
    let calls = 0;
    const off = useTradeTapeStore.subscribe(() => calls++);
    tapeActions.appendTrades([]);
    off();
    expect(calls).toBe(0);
  });
});
