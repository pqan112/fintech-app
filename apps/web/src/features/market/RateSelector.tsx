import { MARKET_RATES } from '@fintech/shared';
import { useConnectionStore, useIsOpen } from '../../store/connection-store';
import { useRenderCount } from '../../store/metrics-store';
import { realtime } from '../../realtime/runtime';

export function RateSelector() {
  useRenderCount('RateSelector');
  const rate = useConnectionStore((s) => s.rate);
  const open = useIsOpen();
  return (
    <div className="row">
      {MARKET_RATES.map((r) => (
        <button key={r} onClick={() => realtime.setRate(r)} disabled={!open || rate === r}>
          {r} msg/s
        </button>
      ))}
      <span className="muted">current: {rate ?? '—'}</span>
    </div>
  );
}
