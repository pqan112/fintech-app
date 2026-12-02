import { useEffect, useState } from 'react';
import type { ServerMetricsResponse } from '@fintech/shared';
import { fetchServerMetrics } from '../../api/server-metrics';
import { useRenderCount } from '../../store/metrics-store';

/** Polling is fine here: one small request every 2 s, and metrics are not realtime data. */
const POLL_MS = 2000;

/**
 * Lesson 14: the SERVER side of the four frequencies, plus the defences.
 * Local useState: nothing else in the app needs these numbers.
 */
export function ServerMetricsPanel() {
  useRenderCount('ServerMetricsPanel');
  const [m, setM] = useState<ServerMetricsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let controller = new AbortController();
    const load = () => {
      controller.abort();
      controller = new AbortController();
      fetchServerMetrics(controller.signal).then(
        (next) => {
          setM(next);
          setError(null);
        },
        (err: unknown) => {
          if (!controller.signal.aborted)
            setError(err instanceof Error ? err.message : String(err));
        },
      );
    };
    load();
    const timer = setInterval(load, POLL_MS);
    return () => {
      clearInterval(timer);
      controller.abort();
    };
  }, []);

  if (error) return <p className="error">GET /api/metrics: {error}</p>;
  if (!m) return <p className="muted">loading server metrics…</p>;
  const rejected = Object.entries(m.totals.rejected)
    .map(([code, n]) => `${code} ${n}`)
    .join(', ');
  return (
    <table>
      <tbody>
        <tr>
          <th>Connections</th>
          <td>{m.connections}</td>
          <th>Uptime</th>
          <td>{m.uptimeSeconds} s</td>
        </tr>
        <tr>
          <th>Frames out / s</th>
          <td>{m.perSecond.framesOut}</td>
          <th>KB out / s</th>
          <td>{(m.perSecond.bytesOut / 1024).toFixed(1)}</td>
        </tr>
        <tr>
          <th>Frames in / s</th>
          <td>{m.perSecond.framesIn}</td>
          <th>Rejected frames</th>
          <td>{rejected || 0}</td>
        </tr>
        <tr>
          <th>Rate limited</th>
          <td>
            {m.totals.rateLimited} commands · {m.totals.rateLimitCloses} closes (1008)
          </td>
          <th>Origin rejected</th>
          <td>{m.totals.originRejected}</td>
        </tr>
        <tr>
          <th>Slow consumers</th>
          <td>
            {m.totals.slowDropped} frames dropped · {m.totals.slowTerminated} terminated
          </td>
          <th>Event loop lag</th>
          <td className={m.eventLoopLagMs.p99 > 50 ? 'error' : ''}>
            p50 {m.eventLoopLagMs.p50} · p99 {m.eventLoopLagMs.p99} · max {m.eventLoopLagMs.max} ms
          </td>
        </tr>
        <tr>
          <th>Memory</th>
          <td colSpan={3}>
            RSS {m.memory.rssMb} MB · heap {m.memory.heapUsedMb} MB
          </td>
        </tr>
      </tbody>
    </table>
  );
}
