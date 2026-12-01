import type { MarketSymbol, Order } from '@fintech/shared';
import type { Order as OrderRow } from '../generated/prisma/client.js';

/**
 * Database row → protocol DTO. The only place where the two shapes meet.
 *
 * - Decimal → string with toFixed(): exact, and never exponent notation ("1e-8" would fail
 *   the protocol's decimal regex). toString() can produce exponents for tiny values.
 * - Date → ISO string.
 * - symbol is TEXT in the database; only OrdersService writes it, from a MarketSymbol.
 */
export function toOrderDto(row: OrderRow): Order {
  return {
    id: row.id,
    symbol: row.symbol as MarketSymbol,
    side: row.side,
    price: row.price.toFixed(),
    quantity: row.quantity.toFixed(),
    filledQuantity: row.filledQuantity.toFixed(),
    status: row.status,
    version: row.version,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
