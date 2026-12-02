import { create } from 'zustand';
import type { Order } from '@fintech/shared';

export interface OrdersState {
  /** Written by OrderSync (Lesson 06): REST snapshot + ORDER_UPDATED events. */
  orders: Order[];
}

const INITIAL: OrdersState = { orders: [] };

/** Lesson 07: a market tick never touches this store, so the orders table stays still. */
export const useOrdersStore = create<OrdersState>()(() => INITIAL);

export const ordersActions = {
  setOrders: (orders: Order[]) => useOrdersStore.setState({ orders }),
  reset: () => useOrdersStore.setState(INITIAL, true),
};

export const useOrders = () => useOrdersStore((s) => s.orders);
