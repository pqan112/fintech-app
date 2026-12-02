import type { MarketSymbol, Transaction } from '@fintech/shared';
import type { Transaction as TransactionRow } from '../generated/prisma/client.js';

/** Database row → protocol DTO (same rules as order-mapper.ts: toFixed, ISO dates). */
export function toTransactionDto(row: TransactionRow): Transaction {
  return {
    id: row.id,
    orderId: row.orderId,
    symbol: row.symbol as MarketSymbol,
    side: row.side,
    price: row.price.toFixed(),
    quantity: row.quantity.toFixed(),
    amount: row.amount.toFixed(),
    createdAt: row.createdAt.toISOString(),
  };
}
