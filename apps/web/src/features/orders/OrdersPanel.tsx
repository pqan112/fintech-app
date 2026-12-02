import { useMetrics, useRenderCount } from '../../store/metrics-store';
import { useOrders } from '../../store/orders-store';
import { OrdersTable } from './OrdersTable';

export function OrdersPanel() {
  const stats = useMetrics((m) => m.orders);
  return (
    <>
      <h3>Orders (Lesson 06: REST snapshot + WS incremental)</h3>
      <p className="muted">
        stream orders · status:{' '}
        <span className={stats?.status === 'LIVE' ? '' : 'error'}>{stats?.status ?? '—'}</span> ·
        last seq: {stats?.lastSeq ?? '—'} · buffered: {stats?.buffered ?? 0} · snapshots:{' '}
        {stats?.snapshots ?? 0} · dropped by snapshot: {stats?.droppedBySnapshot ?? 0} · gaps:{' '}
        {stats?.gaps ?? 0}
      </p>
      <OrdersList />
    </>
  );
}

/**
 * Separate from OrdersPanel on purpose: the stats line above re-renders 4 times per second
 * (metrics publish). The table only re-renders when the orders array changes.
 */
function OrdersList() {
  useRenderCount('OrdersTable');
  const orders = useOrders();
  return <OrdersTable orders={orders} />;
}
