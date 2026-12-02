import { useMetrics } from '../../store/metrics-store';

/**
 * Lesson 09: the four frequencies, left to right along the pipeline. At 1000 msg/s in
 * "per frame" mode, expect roughly: network 1000 → processed 1000 → coalesced ~900 →
 * state updates ≤ 60 → renders a few per update → FPS ~60.
 *
 * Re-renders on each metrics publish (4/s), like the other debug tables.
 */
export function FrequencyPanel() {
  const perSec = useMetrics((m) => m.perSec);
  const totals = useMetrics((m) => m.totals);
  const rows: Array<[string, string, number, number | null]> = [
    ['Network', 'frames from the socket', perSec.network, null],
    ['Processed', 'passed seq checks', perSec.processed, totals.processed],
    ['Coalesced', 'replaced before shown', perSec.coalesced, totals.coalesced],
    ['Trimmed', 'trades beyond the tape limit', perSec.trimmed, totals.trimmed],
    ['State updates', 'market store writes', perSec.stateUpdates, totals.stateUpdates],
    ['Renders', 'component commits', perSec.renders, null],
    ['FPS', 'frames the browser drew', perSec.fps, null],
  ];
  return (
    <table className="market">
      <thead>
        <tr>
          <th>Stage</th>
          <th>Meaning</th>
          <th>/s</th>
          <th>Total</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(([stage, meaning, rate, total]) => (
          <tr key={stage}>
            <td>{stage}</td>
            <td className="muted">{meaning}</td>
            <td>{rate}</td>
            <td>{total ?? '—'}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
