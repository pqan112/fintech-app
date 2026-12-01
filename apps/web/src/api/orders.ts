import { OrdersSnapshotResponseSchema, type OrdersSnapshotResponse } from '@fintech/shared';
import { getJson } from './http';

/** Lesson 06: GET /api/orders — orders + the "orders" stream seq they are valid up to. */
export function fetchOrdersSnapshot(signal?: AbortSignal): Promise<OrdersSnapshotResponse> {
  return getJson('/api/orders', OrdersSnapshotResponseSchema, signal);
}
