import { useEffect, useState } from 'react';
import { SYMBOLS } from '@fintech/shared';
import { fetchHealth } from './api/health';
import { startRealtime } from './realtime/runtime';
import { ConnectionPanel } from './features/connection/ConnectionPanel';
import { DynamicDashboard } from './features/sdui/DynamicDashboard';

type ApiStatus =
  { kind: 'loading' } | { kind: 'ok'; at: string } | { kind: 'error'; message: string };

export function App() {
  const [api, setApi] = useState<ApiStatus>({ kind: 'loading' });

  // Lesson 07: the realtime pipeline lives outside React. App only starts it and stops it.
  useEffect(() => startRealtime(), []);

  useEffect(() => {
    const controller = new AbortController();
    fetchHealth(controller.signal)
      .then((h) => setApi({ kind: 'ok', at: h.timestamp }))
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setApi({ kind: 'error', message: err instanceof Error ? err.message : String(err) });
      });
    return () => controller.abort();
  }, []);

  return (
    <main>
      <h1>Fintech Realtime Lab</h1>
      <p>Symbols: {SYMBOLS.join(' · ')}</p>
      <p>
        REST /api/health: {api.kind === 'loading' && 'checking…'}
        {api.kind === 'ok' && <span className="ok">ok ({api.at})</span>}
        {api.kind === 'error' && <span className="error">{api.message}</span>}
      </p>
      <DynamicDashboard />
      <ConnectionPanel />
    </main>
  );
}
