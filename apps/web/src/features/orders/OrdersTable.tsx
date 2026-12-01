import type { Order } from '@fintech/shared';

/**
 * Lesson 06: presentational only. The rows come from OrderSync (REST snapshot + events).
 * Amounts are shown as the decimal strings the server sent: no parseFloat, no rounding.
 */
export function OrdersTable({ orders }: { orders: Order[] }) {
  if (orders.length === 0) return <p className="muted">no orders yet</p>;
  return (
    <table className="market">
      <thead>
        <tr>
          <th>Time</th>
          <th>Symbol</th>
          <th>Side</th>
          <th>Price</th>
          <th>Filled / Qty</th>
          <th>Status</th>
          <th>v</th>
        </tr>
      </thead>
      <tbody>
        {orders.map((o) => (
          <tr key={o.id} className={o.status === 'CANCELED' ? 'muted' : ''}>
            <td>{new Date(o.createdAt).toLocaleTimeString()}</td>
            <td>{o.symbol}</td>
            <td className={o.side === 'BUY' ? 'ok' : 'error'}>{o.side}</td>
            <td>{o.price}</td>
            <td>
              {o.filledQuantity} / {o.quantity}
            </td>
            <td>{o.status}</td>
            <td>{o.version}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
