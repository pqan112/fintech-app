import { useMetrics } from '../../store/metrics-store';

/**
 * Lesson 10: time spent rendering, per <ProfiledSection>, measured by React (dev only).
 * Renders/s says HOW OFTEN; this says HOW MUCH each costs. Compare at 1000 msg/s.
 */
export function RenderTimes() {
  const times = useMetrics((m) => m.renderTime);
  const regions = Object.keys(times).sort();
  if (regions.length === 0) return <p className="muted">no Profiler data (production build?)</p>;
  return (
    <table className="market">
      <thead>
        <tr>
          <th>Region</th>
          <th>ms/s</th>
          <th>commits/s</th>
          <th>max ms</th>
        </tr>
      </thead>
      <tbody>
        {regions.map((r) => (
          <tr key={r}>
            <td>{r}</td>
            <td>{times[r]!.msPerSec.toFixed(1)}</td>
            <td>{times[r]!.commitsPerSec}</td>
            <td>{times[r]!.maxMs.toFixed(1)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/**
 * Lesson 07: render frequency per component, to SEE selective subscriptions.
 * Push 1000 msg/s: the price rows climb, OrdersTable and ConnectionControls stay flat.
 *
 * This table does not count itself: it re-renders on every metrics publish (4/s), by design.
 */
export function RenderCounts() {
  const renders = useMetrics((m) => m.renders);
  const names = Object.keys(renders).sort();
  return (
    <table className="market">
      <thead>
        <tr>
          <th>Component</th>
          <th>Renders/s</th>
          <th>Total</th>
        </tr>
      </thead>
      <tbody>
        {names.map((name) => (
          <tr key={name}>
            <td>{name}</td>
            <td>{renders[name]!.perSec}</td>
            <td>{renders[name]!.total}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
