import type { WidgetPropsOf } from '@fintech/shared';
import { useQuote } from '../../../store/market-store';

/** One number from the quote. Selects only its symbol's quote (Lesson 07 selective subscription). */
export function MetricCard({ title, symbol, field }: WidgetPropsOf<'metric-card'>) {
  const quote = useQuote(symbol);
  return (
    <div className="widget metric-card">
      <div className="muted">{title}</div>
      <div className="metric-value">{quote?.[field] ?? '—'}</div>
    </div>
  );
}
