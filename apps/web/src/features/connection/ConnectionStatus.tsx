import { useConnectionStore } from '../../store/connection-store';
import { useMetrics, useRenderCount } from '../../store/metrics-store';

/** Socket state. Re-renders when the ConnectionManager snapshot changes (state, RTT, retry). */
export function ConnectionStatus() {
  useRenderCount('ConnectionStatus');
  const conn = useConnectionStore((s) => s.connection);
  return (
    <>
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
    </>
  );
}

/**
 * Two stores in one component: session fields from Zustand (change ~1/s with SERVER_TIME),
 * counters from the hand-written metrics store (published every 250 ms).
 */
export function SessionInfo() {
  useRenderCount('SessionInfo');
  const clientId = useConnectionStore((s) => s.clientId);
  const serverTime = useConnectionStore((s) => s.serverTime);
  const lastControlSeq = useConnectionStore((s) => s.lastControlSeq);
  const received = useMetrics((m) => m.received);
  const invalid = useMetrics((m) => m.invalid);
  const msgPerSec = useMetrics((m) => m.msgPerSec);
  return (
    <p className="muted">
      clientId: {clientId ?? '—'} · server-time: {serverTime ?? '—'} · events: {received} · last
      control seq: {lastControlSeq ?? '—'} · rejected: {invalid} · msg/s: {msgPerSec}
    </p>
  );
}
