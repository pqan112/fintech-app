import type { WidgetPropsOf } from '@fintech/shared';
import { useRecentTrades } from '../../../store/market-store';

export function TradeTable({ symbol, limit }: WidgetPropsOf<'trade-table'>) {
  const trades = useRecentTrades(symbol);
  return (
    <div className="widget">
      <div className="muted">Recent trades {symbol}</div>
      {!trades?.length ? (
        <p className="muted">No trades yet (subscribe to the symbol).</p>
      ) : (
        <table className="market">
          <thead>
            <tr>
              <th>Side</th>
              <th>Price</th>
              <th>Qty</th>
            </tr>
          </thead>
          <tbody>
            {trades.slice(0, limit).map((t) => (
              <tr key={t.tradeId} className={t.side === 'BUY' ? 'ok' : 'error'}>
                <td>{t.side}</td>
                <td>{t.price}</td>
                <td>{t.quantity}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
