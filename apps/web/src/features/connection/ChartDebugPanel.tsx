import { chartActions, HEAVY_DRAW_MS, useChartStore } from '../../store/chart-store';
import { useMetrics } from '../../store/metrics-store';

/**
 * Lesson 11: what the chart's rAF loop did in the last second.
 * At 1 msg/s with "skip clean frames": ~1 draw/s, ~59 skipped. Turn it off: 60 draws/s for
 * the same picture. Turn "heavy draw" on: every draw blows the 16.7 ms budget and FPS falls.
 */
export function ChartDebugPanel() {
  const skipClean = useChartStore((s) => s.skipCleanFrames);
  const heavy = useChartStore((s) => s.heavyDraw);
  const chart = useMetrics((m) => m.chart);
  const fps = useMetrics((m) => m.perSec.fps);
  return (
    <>
      <div className="row">
        <label>
          <input
            type="checkbox"
            checked={skipClean}
            onChange={() => chartActions.toggle('skipCleanFrames')}
          />
          skip clean frames (dirty flag)
        </label>
        <label>
          <input
            type="checkbox"
            checked={heavy}
            onChange={() => chartActions.toggle('heavyDraw')}
          />
          heavy draw (+{HEAVY_DRAW_MS} ms per draw)
        </label>
      </div>
      <table className="market">
        <thead>
          <tr>
            <th>Draws/s</th>
            <th>Skipped/s</th>
            <th>Avg draw ms</th>
            <th>Max draw ms</th>
            <th>FPS</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>{chart.draws}</td>
            <td>{chart.skipped}</td>
            <td>{chart.avgMs.toFixed(2)}</td>
            <td className={chart.maxMs > 16.7 ? 'error' : ''}>{chart.maxMs.toFixed(2)}</td>
            <td>{fps}</td>
          </tr>
        </tbody>
      </table>
    </>
  );
}
