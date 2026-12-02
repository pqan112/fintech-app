import type { WidgetPropsOf } from '@fintech/shared';

/** Registered now so layouts can already ask for "chart". Canvas + rAF comes in Lesson 11. */
export function ChartPlaceholder({ symbol }: WidgetPropsOf<'chart'>) {
  return (
    <div className="widget chart-placeholder">
      <div className="muted">Chart {symbol}</div>
      <p className="muted">Canvas chart arrives in Lesson 11.</p>
    </div>
  );
}
