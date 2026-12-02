import { SYMBOLS, type MarketSymbol } from '@fintech/shared';
import { useIsOpen, useIsSubscribed } from '../../store/connection-store';
import { useLastTrade, useQuote } from '../../store/market-store';
import { useRenderCount } from '../../store/metrics-store';
import { realtime } from '../../realtime/runtime';

/**
 * The table itself selects nothing from the market store, so a tick never re-renders it.
 * Each row subscribes to ITS symbol only: a BTC tick re-renders the BTC row, not ETH.
 */
export function MarketTable() {
  useRenderCount('MarketTable');
  return (
    <table className="market">
      <thead>
        <tr>
          <th>Sub</th>
          <th>Symbol</th>
          <th>Price</th>
          <th>Bid</th>
          <th>Ask</th>
          <th>Last trade</th>
        </tr>
      </thead>
      <tbody>
        {SYMBOLS.map((symbol) => (
          <MarketRow key={symbol} symbol={symbol} />
        ))}
      </tbody>
    </table>
  );
}

function MarketRow({ symbol }: { symbol: MarketSymbol }) {
  useRenderCount(`MarketRow:${symbol}`);
  const quote = useQuote(symbol);
  const lastTrade = useLastTrade(symbol);
  const subscribed = useIsSubscribed(symbol);
  const open = useIsOpen();
  return (
    <tr className={subscribed ? '' : 'muted'}>
      <td>
        <input
          type="checkbox"
          checked={subscribed}
          disabled={!open}
          onChange={(e) => realtime.toggleSubscription(symbol, e.target.checked)}
        />
      </td>
      <td>{symbol}</td>
      <td>{quote?.price ?? '—'}</td>
      <td>{quote?.bid ?? '—'}</td>
      <td>{quote?.ask ?? '—'}</td>
      <td>{lastTrade ? `${lastTrade.side} ${lastTrade.quantity} @ ${lastTrade.price}` : '—'}</td>
    </tr>
  );
}

/** Heading with the stale warning: re-renders only when "open" flips. */
export function MarketHeading() {
  const open = useIsOpen();
  return (
    <h3>Market {!open && <span className="error">(stale: not live, prices may be old)</span>}</h3>
  );
}
