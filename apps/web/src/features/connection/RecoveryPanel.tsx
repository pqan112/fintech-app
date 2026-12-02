import { SYMBOLS } from '@fintech/shared';
import { useConnectionStore } from '../../store/connection-store';
import { useMetrics, useRenderCount } from '../../store/metrics-store';
import { realtime } from '../../realtime/runtime';

/** Lesson 05 controls + counters. Counters come from the metrics store (4 updates/s max). */
export function RecoveryPanel() {
  useRenderCount('RecoveryPanel');
  const faults = useConnectionStore((s) => s.faults);
  const faultStats = useMetrics((m) => m.faults);
  const sync = useMetrics((m) => m.sync);
  return (
    <>
      <div className="row">
        <button onClick={() => realtime.toggleFault('drop')} aria-pressed={faults.drop}>
          {faults.drop ? 'Stop dropping' : 'Drop Messages'}
        </button>
        <button onClick={() => realtime.toggleFault('delay')} aria-pressed={faults.delay}>
          {faults.delay ? 'Stop delaying' : 'Delay Messages'}
        </button>
        <span className="muted">
          drop 5% of market frames · hold 10% for 0–500 ms (reorder) · dropped: {faultStats.dropped}{' '}
          · delayed: {faultStats.delayed}
        </span>
      </div>
      <p className="muted">
        gaps: {sync?.gaps ?? 0} · duplicates ignored: {sync?.duplicates ?? 0} · replays:{' '}
        {sync?.replays ?? 0} · REST snapshots: {sync?.snapshots ?? 0} · held frames dropped by
        snapshot: {sync?.droppedBySnapshot ?? 0}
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
            const s = sync?.streams[symbol];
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
    </>
  );
}
