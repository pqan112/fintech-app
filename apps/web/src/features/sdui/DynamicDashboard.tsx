import { useEffect, useState } from 'react';
import {
  LAYOUT_VARIANTS,
  parseLayout,
  type LayoutDocument,
  type LayoutVariant,
  type ParsedLayout,
} from '@fintech/shared';
import { fetchLayout } from '../../api/layout';
import { useRenderCount } from '../../store/metrics-store';
import { FallbackWidget } from './FallbackWidget';
import { renderWidget } from './registry';
import { WidgetErrorBoundary } from './WidgetErrorBoundary';

/**
 * Used when the server's layout cannot be loaded or is rejected as a whole. Shipped with the
 * client, so the page is never empty. Kept tiny on purpose: the server owns the real layouts.
 */
const BUILT_IN_LAYOUT: LayoutDocument = {
  version: 1,
  variant: 'default',
  widgets: [
    {
      id: 'builtin-btc',
      component: 'metric-card',
      props: { title: 'BTC price', symbol: 'BTCUSDT', field: 'price' },
    },
  ],
};

type LayoutState =
  | { kind: 'loading' }
  | { kind: 'ok'; layout: ParsedLayout }
  | { kind: 'fallback'; layout: ParsedLayout; reason: string };

function builtIn(reason: string): LayoutState {
  const parsed = parseLayout(BUILT_IN_LAYOUT);
  if (!parsed.ok) throw new Error(`built-in layout is invalid: ${parsed.error}`);
  return { kind: 'fallback', layout: parsed.layout, reason };
}

export function DynamicDashboard() {
  useRenderCount('DynamicDashboard');
  const [variant, setVariant] = useState<LayoutVariant>('default');
  const [state, setState] = useState<LayoutState>({ kind: 'loading' });

  useEffect(() => {
    const controller = new AbortController();
    fetchLayout(variant, controller.signal)
      .then((result) =>
        setState(result.ok ? { kind: 'ok', layout: result.layout } : builtIn(result.error)),
      )
      .catch((err: unknown) => {
        if (controller.signal.aborted) return; // a newer variant was picked: ignore this answer
        setState(builtIn(err instanceof Error ? err.message : String(err)));
      });
    return () => controller.abort();
  }, [variant]);

  const invalid =
    state.kind === 'loading' ? 0 : state.layout.slots.filter((s) => s.kind === 'invalid').length;

  return (
    <section className="panel">
      <h2>Server-driven dashboard (Lesson 08)</h2>
      <div className="row">
        layout from server:
        {LAYOUT_VARIANTS.map((v) => (
          <button key={v} disabled={v === variant} onClick={() => setVariant(v)}>
            {v}
          </button>
        ))}
      </div>
      {state.kind === 'loading' && <p className="muted">loading layout…</p>}
      {state.kind === 'fallback' && <p className="error">Using built-in layout: {state.reason}</p>}
      {state.kind !== 'loading' && (
        <>
          <p className="muted">
            {state.layout.slots.length} widgets · {invalid} rejected
          </p>
          <div className="widget-grid">
            {state.layout.slots.map((slot, i) =>
              slot.kind === 'widget' ? (
                <WidgetErrorBoundary key={`${i}:${slot.widget.id}`} widgetId={slot.widget.id}>
                  {renderWidget(slot.widget)}
                </WidgetErrorBoundary>
              ) : (
                <FallbackWidget
                  key={`${i}:${slot.id}`}
                  title={`${slot.id}: ${slot.reason}`}
                  detail={`${slot.component} · ${slot.detail}`}
                />
              ),
            )}
          </div>
        </>
      )}
    </section>
  );
}
