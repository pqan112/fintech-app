import { useConnectionStore } from '../../store/connection-store';
import { useRenderCount } from '../../store/metrics-store';
import { FLUSH_MODES } from '../../realtime/flush-scheduler';
import { realtime } from '../../realtime/runtime';

const LABELS: Record<(typeof FLUSH_MODES)[number], string> = {
  immediate: 'immediate (no batching)',
  frame: 'per frame (rAF)',
  '100ms': 'throttle 100 ms',
  '500ms': 'throttle 500 ms',
};

/** Lesson 09: switch how often market batches reach the store, live. */
export function FlushModeSelector() {
  useRenderCount('FlushModeSelector');
  const mode = useConnectionStore((s) => s.flushMode);
  return (
    <div className="row">
      store writes:
      {FLUSH_MODES.map((m) => (
        <button key={m} disabled={m === mode} onClick={() => realtime.setFlushMode(m)}>
          {LABELS[m]}
        </button>
      ))}
    </div>
  );
}
