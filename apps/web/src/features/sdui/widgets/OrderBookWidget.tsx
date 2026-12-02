import type { WidgetPropsOf } from '@fintech/shared';
import { useBook } from '../../../store/market-store';
import { OrderBookTable } from '../../market/OrderBookTable';

/** Reuses the Lesson 03 table. The server only chooses symbol and depth (1..10). */
export function OrderBookWidget({ symbol, depth }: WidgetPropsOf<'order-book'>) {
  const book = useBook(symbol);
  // Sliced during render, NOT in the selector: a selector returning a new object every time
  // would re-render on every store change (Lesson 07 pitfall).
  const top = book && { ...book, bids: book.bids.slice(0, depth), asks: book.asks.slice(0, depth) };
  return (
    <div className="widget">
      <div className="muted">Order book {symbol}</div>
      <OrderBookTable book={top} />
    </div>
  );
}
