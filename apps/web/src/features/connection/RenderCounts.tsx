import { useMetrics } from '../../store/metrics-store';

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
