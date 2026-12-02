import type { Transaction } from '@fintech/shared';

/** tx('c', 3): id "c" at second 3. Larger second = newer. */
export function tx(id: string, second: number): Transaction {
  return {
    id,
    orderId: 'o1',
    symbol: 'BTCUSDT',
    side: 'BUY',
    price: '90000',
    quantity: '0.001',
    amount: '90',
    createdAt: `2026-12-02T10:00:${String(second).padStart(2, '0')}.000Z`,
  };
}
