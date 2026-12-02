import { randomUUID } from 'node:crypto';
import { SYMBOLS, type MarketSymbol } from '@fintech/shared';
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';

export interface SeedOptions {
  /** Filled orders to invent. Each has 1-4 fills, so about 2.5 transactions per order. */
  orders?: number;
  /** History spreads over this many days before `now`. */
  days?: number;
  now?: number;
  random?: () => number;
}

const BASE_PRICE: Record<MarketSymbol, number> = { BTCUSDT: 90_000, ETHUSDT: 3_000, SOLUSDT: 150 };
const LOT = new Prisma.Decimal('0.001');
const DAY_MS = 86_400_000;

interface SeedTransaction {
  id: string;
  orderId: string;
  symbol: MarketSymbol;
  side: 'BUY' | 'SELL';
  price: Prisma.Decimal;
  quantity: Prisma.Decimal;
  amount: Prisma.Decimal;
  createdAt: Date;
}

/**
 * Lesson 12: invent a few thousand past fills, so there is history to scroll through.
 * (The live simulator adds one every few seconds: it would take hours to fill a page.)
 *
 * Imported history: the orders are FILLED and have no order_events rows (they were never
 * "published"). Some fills share the exact same millisecond ON PURPOSE: that is the case the
 * id tie-breaker of the cursor exists for.
 *
 * Rows are inserted oldest first, so transactions.seq grows with time like live rows do.
 */
export async function seedTransactions(
  prisma: PrismaService,
  options: SeedOptions = {},
): Promise<{ orders: number; transactions: number }> {
  const count = options.orders ?? 2000;
  const days = options.days ?? 7;
  const now = options.now ?? Date.now();
  const random = options.random ?? Math.random;
  const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)]!;

  const orders: Prisma.OrderCreateManyInput[] = [];
  const transactions: SeedTransaction[] = [];
  let previousFillAt = now - days * DAY_MS;

  for (let i = 0; i < count; i += 1) {
    const id = randomUUID();
    const symbol = pick(SYMBOLS);
    const side = random() < 0.5 ? 'BUY' : 'SELL';
    const price = new Prisma.Decimal(BASE_PRICE[symbol] * (0.98 + 0.04 * random())).toDecimalPlaces(
      2,
    );
    const lots = 5 + Math.floor(random() * 496);
    const quantity = LOT.times(lots);
    // Leave a minute at the end so the last fills are still in the past.
    const createdAt = now - 60_000 - Math.floor(random() * days * DAY_MS);

    // Split the lots into 1-4 fills of at least one lot each.
    const fills = 1 + Math.floor(random() * 4);
    let left = lots;
    let at = createdAt;
    for (let f = 0; f < fills && left > 0; f += 1) {
      const take = f === fills - 1 ? left : Math.max(1, Math.floor(left * random()));
      left -= take;
      // ~10 %: same millisecond as the previous fill (of any order). Otherwise a bit later.
      at = random() < 0.1 ? previousFillAt : at + Math.floor(random() * 20_000);
      previousFillAt = at;
      const executed = LOT.times(take);
      transactions.push({
        id: randomUUID(),
        orderId: id,
        symbol,
        side,
        price,
        quantity: executed,
        amount: price.times(executed),
        createdAt: new Date(at),
      });
    }
    orders.push({
      id,
      symbol,
      side,
      price,
      quantity,
      filledQuantity: quantity,
      status: 'FILLED',
      version: 1 + fills,
      createdAt: new Date(createdAt),
      updatedAt: new Date(Math.max(at, createdAt)),
    });
  }

  // Oldest first (then by id, the same order the cursor uses): seq follows time.
  transactions.sort(
    (a, b) => a.createdAt.getTime() - b.createdAt.getTime() || (a.id < b.id ? -1 : 1),
  );

  await prisma.$transaction(async (tx) => {
    for (let i = 0; i < orders.length; i += 1000) {
      await tx.order.createMany({ data: orders.slice(i, i + 1000) });
    }
    for (let i = 0; i < transactions.length; i += 1000) {
      await tx.transaction.createMany({ data: transactions.slice(i, i + 1000) });
    }
  });
  return { orders: orders.length, transactions: transactions.length };
}
