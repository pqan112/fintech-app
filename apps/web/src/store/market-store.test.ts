import type { MarketSymbol, PriceUpdate } from '@fintech/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TradeCreated } from '@fintech/shared';
import { RECENT_TRADES_LIMIT, marketActions, useMarketStore } from './market-store';

const quote = (symbol: MarketSymbol, price: string): PriceUpdate => ({
  symbol,
  price,
  bid: price,
  ask: price,
});

describe('market store (Lesson 07)', () => {
  beforeEach(() => marketActions.reset());

  it('a BTC tick keeps the ETH row reference: ETH components do not re-render', () => {
    marketActions.applyPrice(quote('BTCUSDT', '90000.00'));
    marketActions.applyPrice(quote('ETHUSDT', '3000.00'));
    const eth = useMarketStore.getState().rows.ETHUSDT;
    const btc = useMarketStore.getState().rows.BTCUSDT;

    marketActions.applyPrice(quote('BTCUSDT', '90001.00'));

    const rows = useMarketStore.getState().rows;
    expect(rows.ETHUSDT).toBe(eth); // same reference → Object.is says "unchanged"
    expect(rows.BTCUSDT).not.toBe(btc);
    expect(rows.BTCUSDT?.quote?.price).toBe('90001.00');
  });

  it('a selector only "fires" when its slice changes', () => {
    const select = (s: ReturnType<typeof useMarketStore.getState>) => s.rows.ETHUSDT?.quote;
    const listener = vi.fn();
    // Same check Zustand's hook does: run the selector, compare with Object.is.
    let last = select(useMarketStore.getState());
    const off = useMarketStore.subscribe((s) => {
      const next = select(s);
      if (!Object.is(next, last)) listener(next);
      last = next;
    });
    marketActions.applyPrice(quote('BTCUSDT', '1.00'));
    marketActions.applyPrice(quote('BTCUSDT', '2.00'));
    expect(listener).not.toHaveBeenCalled();
    marketActions.applyPrice(quote('ETHUSDT', '3.00'));
    expect(listener).toHaveBeenCalledTimes(1);
    off();
  });

  it('price, trade and book live side by side in one row', () => {
    marketActions.applyPrice(quote('BTCUSDT', '1.00'));
    marketActions.applyTrade({
      tradeId: 't1',
      symbol: 'BTCUSDT',
      price: '1.00',
      quantity: '0.5',
      side: 'BUY',
    });
    const row = useMarketStore.getState().rows.BTCUSDT;
    expect(row?.quote?.price).toBe('1.00');
    expect(row?.lastTrade?.tradeId).toBe('t1');
  });

  it('recentTrades keeps the newest trades first, capped (Lesson 08)', () => {
    const trade = (n: number): TradeCreated => ({
      tradeId: `t${n}`,
      symbol: 'SOLUSDT',
      price: '1.00',
      quantity: '1',
      side: 'SELL',
    });
    for (let n = 1; n <= RECENT_TRADES_LIMIT + 5; n++) marketActions.applyTrade(trade(n));
    const trades = useMarketStore.getState().rows.SOLUSDT?.recentTrades ?? [];
    expect(trades).toHaveLength(RECENT_TRADES_LIMIT);
    expect(trades[0]?.tradeId).toBe(`t${RECENT_TRADES_LIMIT + 5}`);
    expect(trades.at(-1)?.tradeId).toBe('t6');
    // A new trade makes a new array: the trade-table selector sees a change.
    marketActions.applyTrade(trade(99));
    expect(useMarketStore.getState().rows.SOLUSDT?.recentTrades).not.toBe(trades);
  });

  it('applyBatch: one notification for the whole batch, untouched rows keep their reference (Lesson 09)', () => {
    marketActions.applyPrice(quote('SOLUSDT', '5.00'));
    const sol = useMarketStore.getState().rows.SOLUSDT;
    const listener = vi.fn();
    const off = useMarketStore.subscribe(listener);
    const t1: TradeCreated = {
      tradeId: 'a',
      symbol: 'BTCUSDT',
      price: '1',
      quantity: '1',
      side: 'BUY',
    };
    const t2: TradeCreated = { ...t1, tradeId: 'b' };
    marketActions.applyBatch({
      quotes: [quote('BTCUSDT', '1.00'), quote('ETHUSDT', '2.00')],
      books: [],
      trades: [t1, t2],
    });
    off();
    expect(listener).toHaveBeenCalledTimes(1);
    const rows = useMarketStore.getState().rows;
    expect(rows.SOLUSDT).toBe(sol);
    expect(rows.BTCUSDT?.quote?.price).toBe('1.00');
    expect(rows.BTCUSDT?.lastTrade?.tradeId).toBe('b');
    expect(rows.BTCUSDT?.recentTrades?.map((t) => t.tradeId)).toEqual(['b', 'a']);
  });

  it('applySnapshot replaces quote/book it carries, keeps what it does not (null)', () => {
    marketActions.applyPrice(quote('BTCUSDT', '1.00'));
    marketActions.applySnapshot({
      epoch: 'e1',
      symbol: 'BTCUSDT',
      seq: 10,
      quote: quote('BTCUSDT', '10.00'),
      book: null,
    });
    expect(useMarketStore.getState().rows.BTCUSDT?.quote?.price).toBe('10.00');
    expect(useMarketStore.getState().rows.BTCUSDT?.book).toBeUndefined();
  });
});
