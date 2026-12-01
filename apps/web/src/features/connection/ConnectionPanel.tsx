import { useState, type FormEvent } from 'react';
import { SYMBOLS } from '@fintech/shared';
import { useConnection } from '../../realtime/useConnection';

export function ConnectionPanel() {
  const c = useConnection();
  const [text, setText] = useState('hello');
  const open = c.status === 'open';

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    c.sendEcho(text);
  };

  return (
    <section className="panel">
      <h2>WebSocket</h2>
      <p>
        Status: <span className={`badge badge-${c.status}`}>{c.status.toUpperCase()}</span>
        {c.lastClose && (
          <span className="muted">
            {' '}
            last close: {c.lastClose.code} {c.lastClose.wasClean ? '(clean)' : '(abnormal)'}
          </span>
        )}
      </p>
      <p className="muted">
        clientId: {c.clientId ?? '—'} · server-time: {c.serverTime ?? '—'} · events: {c.received} ·
        last seq: {c.lastSeq ?? '—'} · rejected: {c.invalid}
      </p>

      <div className="row">
        <button onClick={c.connect} disabled={open || c.status === 'connecting'}>
          Connect
        </button>
        <button onClick={c.disconnect} disabled={!open}>
          Disconnect
        </button>
        <form onSubmit={onSubmit} className="row">
          <input value={text} onChange={(e) => setText(e.target.value)} />
          <button type="submit" disabled={!open}>
            Send echo
          </button>
        </form>
      </div>

      <h3>Market (stub feed, 1 tick/s)</h3>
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
          {SYMBOLS.map((symbol) => {
            const row = c.market[symbol];
            const subscribed = c.subscriptions.includes(symbol);
            return (
              <tr key={symbol} className={subscribed ? '' : 'muted'}>
                <td>
                  <input
                    type="checkbox"
                    checked={subscribed}
                    disabled={!open}
                    onChange={(e) => c.toggleSubscription(symbol, e.target.checked)}
                  />
                </td>
                <td>{symbol}</td>
                <td>{row?.quote?.price ?? '—'}</td>
                <td>{row?.quote?.bid ?? '—'}</td>
                <td>{row?.quote?.ask ?? '—'}</td>
                <td>
                  {row?.lastTrade
                    ? `${row.lastTrade.side} ${row.lastTrade.quantity} @ ${row.lastTrade.price}`
                    : '—'}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>

      <h3>Debug: send a bad frame</h3>
      <div className="row">
        <button onClick={() => c.sendBadFrame('bad-json')} disabled={!open}>
          Invalid JSON
        </button>
        <button onClick={() => c.sendBadFrame('unknown-type')} disabled={!open}>
          Unknown type
        </button>
        <button onClick={() => c.sendBadFrame('bad-payload')} disabled={!open}>
          Invalid payload
        </button>
      </div>

      <ol className="log">
        {c.log.map((entry) => (
          <li key={entry.id} className={`log-${entry.direction}`}>
            <span className="muted">{entry.at}</span>{' '}
            {entry.direction === 'in'
              ? '⬇'
              : entry.direction === 'out'
                ? '⬆'
                : entry.direction === 'error'
                  ? '✖'
                  : '•'}{' '}
            {entry.text}
          </li>
        ))}
      </ol>
    </section>
  );
}
