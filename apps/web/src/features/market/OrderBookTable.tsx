import type { OrderBookUpdate } from '@fintech/shared';

/**
 * Presentational only: renders the snapshot it is given. Asks are shown highest first
 * so the best bid and best ask meet in the middle, like on an exchange.
 */
export function OrderBookTable({ book }: { book: OrderBookUpdate | undefined }) {
  if (!book) return <p className="muted">No order book yet (subscribe to the symbol).</p>;
  const asks = [...book.asks].reverse();
  return (
    <table className="market">
      <thead>
        <tr>
          <th>Price</th>
          <th>Quantity</th>
        </tr>
      </thead>
      <tbody>
        {asks.map((level) => (
          <tr key={`a-${level.price}`} className="error">
            <td>{level.price}</td>
            <td>{level.quantity}</td>
          </tr>
        ))}
        {book.bids.map((level) => (
          <tr key={`b-${level.price}`} className="ok">
            <td>{level.price}</td>
            <td>{level.quantity}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
