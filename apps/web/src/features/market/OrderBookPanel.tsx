import { useState } from 'react';
import { SYMBOLS, type MarketSymbol } from '@fintech/shared';
import { useBook } from '../../store/market-store';
import { useRenderCount } from '../../store/metrics-store';
import { OrderBookTable } from './OrderBookTable';

/** Picks the symbol (local UI state: useState is right here) and reads only that book. */
export function OrderBookPanel() {
  useRenderCount('OrderBookPanel');
  const [symbol, setSymbol] = useState<MarketSymbol>('BTCUSDT');
  const book = useBook(symbol);
  return (
    <>
      <h3>
        Order book{' '}
        <select value={symbol} onChange={(e) => setSymbol(e.target.value as MarketSymbol)}>
          {SYMBOLS.map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
      </h3>
      <OrderBookTable book={book} />
    </>
  );
}
