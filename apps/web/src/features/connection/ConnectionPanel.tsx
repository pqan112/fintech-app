import { useState, type FormEvent } from 'react';
import { useConnection } from '../../realtime/useConnection';

export function ConnectionPanel() {
  const { status, lastClose, clientId, serverTime, received, log, connect, disconnect, sendEcho } =
    useConnection();
  const [text, setText] = useState('hello');

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    sendEcho(text);
  };

  return (
    <section className="panel">
      <h2>WebSocket</h2>
      <p>
        Status: <span className={`badge badge-${status}`}>{status.toUpperCase()}</span>
        {lastClose && (
          <span className="muted">
            {' '}
            last close: {lastClose.code} {lastClose.wasClean ? '(clean)' : '(abnormal)'}
          </span>
        )}
      </p>
      <p className="muted">
        clientId: {clientId ?? '—'} · server-time: {serverTime ?? '—'} · frames received: {received}
      </p>

      <div className="row">
        <button onClick={connect} disabled={status === 'open' || status === 'connecting'}>
          Connect
        </button>
        <button onClick={disconnect} disabled={status !== 'open'}>
          Disconnect
        </button>
        <form onSubmit={onSubmit} className="row">
          <input value={text} onChange={(e) => setText(e.target.value)} />
          <button type="submit" disabled={status !== 'open'}>
            Send echo
          </button>
        </form>
      </div>

      <ol className="log">
        {log.map((entry) => (
          <li key={entry.id} className={`log-${entry.direction}`}>
            <span className="muted">{entry.at}</span>{' '}
            {entry.direction === 'in' ? '⬇' : entry.direction === 'out' ? '⬆' : '•'} {entry.text}
          </li>
        ))}
      </ol>
    </section>
  );
}
