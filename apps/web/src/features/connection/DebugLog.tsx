import { useConnectionStore } from '../../store/connection-store';
import { useRenderCount } from '../../store/metrics-store';

const ICON = { in: '⬇', out: '⬆', error: '✖', system: '•' } as const;

/** Re-renders only when a log line is added (the log array gets a new reference). */
export function DebugLog() {
  useRenderCount('DebugLog');
  const log = useConnectionStore((s) => s.log);
  return (
    <ol className="log">
      {log.map((entry) => (
        <li key={entry.id} className={`log-${entry.direction}`}>
          <span className="muted">{entry.at}</span> {ICON[entry.direction]} {entry.text}
        </li>
      ))}
    </ol>
  );
}
