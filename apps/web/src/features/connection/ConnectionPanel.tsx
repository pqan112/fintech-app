import { useState, type FormEvent } from 'react';
import { MARKET_RATES, SYMBOLS, type MarketSymbol } from '@fintech/shared';
import { useConnection } from '../../realtime/useConnection';
import { OrderBookTable } from '../market/OrderBookTable';
import { OrdersTable } from '../orders/OrdersTable';

export function ConnectionPanel() {
  const c = useConnection();
  const [text, setText] = useState('hello');
  const [bookSymbol, setBookSymbol] = useState<MarketSymbol>('BTCUSDT');
  const conn = c.connection;
  // Commands need a usable socket. RESYNCING is open too, but the app is not live yet.
  const open = conn.state === 'CONNECTED';
  const hasSocket = conn.state === 'CONNECTED' || conn.state === 'RESYNCING';

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    c.sendEcho(text);
  };

  return (
    <section className="panel">
      <h2>WebSocket</h2>
      <p>
        Status: <span className={`badge badge-${conn.state.toLowerCase()}`}>{conn.state}</span>
        {conn.frozen && <span className="badge badge-frozen"> FROZEN</span>}
        {conn.lastClose && (
          <span className="muted">
            {' '}
            last close: {conn.lastClose.code} {conn.lastClose.reason}{' '}
            {conn.lastClose.wasClean ? '(clean)' : '(abnormal)'}
          </span>
        )}
      </p>
      <p className="muted">
        reconnects: {conn.reconnectCount} · failed attempts: {conn.attempt} · next retry:{' '}
        {conn.nextRetryInMs !== null ? `${conn.nextRetryInMs} ms` : '—'} · RTT:{' '}
        {conn.rttMs !== null ? `${conn.rttMs} ms` : '—'}
      </p>
      <p className="muted">
        clientId: {c.clientId ?? '—'} · server-time: {c.serverTime ?? '—'} · events: {c.received} ·
        last control seq: {c.lastControlSeq ?? '—'} · rejected: {c.invalid} · msg/s: {c.msgPerSec}
      </p>

      <div className="row">
        <button onClick={c.connect} disabled={conn.state !== 'DISCONNECTED'}>
          Connect
        </button>
        <button onClick={c.disconnect} disabled={conn.state === 'DISCONNECTED'}>
          Disconnect
        </button>
        <button onClick={c.reconnect}>Reconnect</button>
        <form onSubmit={onSubmit} className="row">
          <input value={text} onChange={(e) => setText(e.target.value)} />
          <button type="submit" disabled={!open}>
            Send echo
          </button>
        </form>
      </div>

      <h3>Debug: break the connection</h3>
      <div className="row">
        <button onClick={c.simulateNetworkFailure} disabled={!open}>
          Simulate Network Failure
        </button>
        <button onClick={c.freeze} disabled={!hasSocket || conn.frozen}>
          Freeze (half-open)
        </button>
        <span className="muted">
          kill the socket (1006) · go silent until the heartbeat notices
        </span>
      </div>

      <h3>Sequence &amp; recovery (Lesson 05)</h3>
      <div className="row">
        <button onClick={() => c.toggleFault('drop')} aria-pressed={c.faults.drop}>
          {c.faults.drop ? 'Stop dropping' : 'Drop Messages'}
        </button>
        <button onClick={() => c.toggleFault('delay')} aria-pressed={c.faults.delay}>
          {c.faults.delay ? 'Stop delaying' : 'Delay Messages'}
        </button>
        <span className="muted">
          drop 5% of market frames · hold 10% for 0–500 ms (reorder) · dropped:{' '}
          {c.faultStats.dropped} · delayed: {c.faultStats.delayed}
        </span>
      </div>
      <p className="muted">
        gaps: {c.sync?.gaps ?? 0} · duplicates ignored: {c.sync?.duplicates ?? 0} · replays:{' '}
        {c.sync?.replays ?? 0} · REST snapshots: {c.sync?.snapshots ?? 0} · held frames dropped by
        snapshot: {c.sync?.droppedBySnapshot ?? 0}
      </p>
      <table className="market">
        <thead>
          <tr>
            <th>Stream</th>
            <th>Status</th>
            <th>Last seq</th>
            <th>Held</th>
          </tr>
        </thead>
        <tbody>
          {SYMBOLS.map((symbol) => {
            const s = c.sync?.streams[symbol];
            return (
              <tr key={symbol}>
                <td>market:{symbol}</td>
                <td>
                  <span className={s?.status === 'LIVE' ? '' : 'error'}>{s?.status ?? '—'}</span>
                </td>
                <td>{s?.lastSeq ?? '—'}</td>
                <td>{s?.pending ?? 0}</td>
              </tr>
            );
          })}
        </tbody>
      </table>

      <h3>Simulator rate (global, all clients)</h3>
      <div className="row">
        {MARKET_RATES.map((r) => (
          <button key={r} onClick={() => c.setRate(r)} disabled={!open || c.rate === r}>
            {r} msg/s
          </button>
        ))}
        <span className="muted">current: {c.rate ?? '—'}</span>
      </div>

      <h3>Market {!open && <span className="error">(stale: not live, prices may be old)</span>}</h3>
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

      <h3>
        Order book{' '}
        <select value={bookSymbol} onChange={(e) => setBookSymbol(e.target.value as MarketSymbol)}>
          {SYMBOLS.map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
      </h3>
      <OrderBookTable book={c.market[bookSymbol]?.book} />

      <h3>Orders (Lesson 06: REST snapshot + WS incremental)</h3>
      <p className="muted">
        stream orders · status:{' '}
        <span className={c.orderStats?.status === 'LIVE' ? '' : 'error'}>
          {c.orderStats?.status ?? '—'}
        </span>{' '}
        · last seq: {c.orderStats?.lastSeq ?? '—'} · buffered: {c.orderStats?.buffered ?? 0} ·
        snapshots: {c.orderStats?.snapshots ?? 0} · dropped by snapshot:{' '}
        {c.orderStats?.droppedBySnapshot ?? 0} · gaps: {c.orderStats?.gaps ?? 0}
      </p>
      <OrdersTable orders={c.orders} />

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
