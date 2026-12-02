import type { ComponentType } from 'react';
import type { Widget, WidgetComponent, WidgetPropsOf } from '@fintech/shared';
import { ChartWidget } from './widgets/ChartWidget';
import { MetricCard } from './widgets/MetricCard';
import { OrderBookWidget } from './widgets/OrderBookWidget';
import { TradeTable } from './widgets/TradeTable';
import { TransactionHistory } from './widgets/TransactionHistory';

/**
 * Lesson 08: the registry. Component NAME (from the server) → component CODE (shipped with
 * the client). The mapped type forces one entry per name in the shared schema: add
 * "heatmap" to WidgetSchema and this file stops compiling until a component exists.
 */
type Registry = { [C in WidgetComponent]: ComponentType<WidgetPropsOf<C>> };

const registry: Registry = {
  'metric-card': MetricCard,
  'order-book': OrderBookWidget,
  'trade-table': TradeTable,
  chart: ChartWidget,
  'transaction-history': TransactionHistory,
};

/**
 * TypeScript cannot follow that widget.component and widget.props belong together through a
 * lookup (a "correlated union"), hence the one cast. It is safe: WidgetSchema validated the
 * pair, and Registry ties each name to the props type of that same name.
 */
export function renderWidget(widget: Widget) {
  const Component = registry[widget.component] as ComponentType<typeof widget.props>;
  return <Component {...widget.props} />;
}
