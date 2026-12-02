import { Injectable } from '@nestjs/common';
import {
  ORDERS_SNAPSHOT_LIMIT,
  type MarketSymbol,
  type Order,
  type OrdersSnapshotResponse,
  type TradeSide,
  type Transaction,
} from '@fintech/shared';
import { Prisma, type Order as OrderRow } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { toTransactionDto } from '../transactions/transaction-mapper.js';
import { toOrderDto } from './order-mapper.js';

/** A committed change: the order after it, and the seq of its OrderEvent row. */
export interface OrderChange {
  seq: number;
  order: Order;
  /** Lesson 12: only on a fill. The execution row, with its "transactions" stream seq. */
  transaction?: { seq: number; transaction: Transaction };
}

/** What one change wrote to the orders table, and (on a fill) how much was executed. */
interface RowChange {
  row: OrderRow;
  executed?: Prisma.Decimal;
}

export interface NewOrder {
  symbol: MarketSymbol;
  side: TradeSide;
  price: string;
  quantity: string;
}

type Tx = Prisma.TransactionClient;

/**
 * Lesson 06: orders in Postgres, and the "orders" stream seq that goes with them.
 *
 * WRITE (one change):
 *   BEGIN
 *     UPDATE/INSERT orders ...            the new state of the order
 *     INSERT order_events ... RETURNING seq   seq = next value of a Postgres sequence
 *   COMMIT
 *   ── only now ──► listeners (OrderEventPublisher sends ORDER_UPDATED with that seq)
 *
 * READ (snapshot): ONE REPEATABLE READ transaction reads the orders AND max(seq). Both
 * queries see the same moment, so "orders" contains exactly the changes 1..seq.
 *
 * Why publish after COMMIT: publishing before could announce a change that then rolls back,
 * and a client would show an order that does not exist.
 *
 * Why writes are serialised (one at a time): with two writes in parallel, the one that took
 * seq 8 could commit and publish BEFORE the one that took seq 7. Clients would see 8 then 7.
 * One writer in one process keeps "seq order = commit order = publish order". (Several api
 * instances would need a different design, e.g. a single writer or reading the event table.)
 */
@Injectable()
export class OrdersService {
  private readonly listeners = new Set<(change: OrderChange) => void>();
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly prisma: PrismaService) {}

  /** Called after COMMIT, in seq order. Returns an unsubscribe function. */
  onChange(listener: (change: OrderChange) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async snapshot(limit: number = ORDERS_SNAPSHOT_LIMIT): Promise<OrdersSnapshotResponse> {
    const [rows, last] = await this.prisma.$transaction(
      [
        this.prisma.order.findMany({
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: limit,
        }),
        this.prisma.orderEvent.aggregate({ _max: { seq: true } }),
      ],
      // Default READ COMMITTED takes a new view per statement: a change committed between
      // the two queries would be in seq but not in the list (or the other way round).
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
    // BIGINT → number: exact up to 2^53 (9 quadrillion events), far beyond this app.
    return { seq: Number(last._max.seq ?? 0n), orders: rows.map(toOrderDto) };
  }

  async openOrders(): Promise<Order[]> {
    const rows = await this.prisma.order.findMany({
      where: { status: { in: ['NEW', 'PARTIALLY_FILLED'] } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    return rows.map(toOrderDto);
  }

  createOrder(input: NewOrder): Promise<OrderChange | null> {
    return this.commit(async (tx) => ({ row: await tx.order.create({ data: input }) }));
  }

  /** Fills up to `quantity` more (never above the order quantity). No-op on a final order. */
  fill(id: string, quantity: string): Promise<OrderChange | null> {
    return this.commit(async (tx) => {
      const row = await tx.order.findUnique({ where: { id } });
      if (!row || isFinal(row)) return null;
      // Prisma.Decimal is exact decimal arithmetic: 0.1 + 0.2 is 0.3 here, unlike number.
      const remaining = row.quantity.minus(row.filledQuantity);
      const executed = Prisma.Decimal.min(quantity, remaining);
      const filled = row.filledQuantity.plus(executed);
      const updated = await tx.order.update({
        where: { id },
        data: {
          filledQuantity: filled,
          status: filled.equals(row.quantity) ? 'FILLED' : 'PARTIALLY_FILLED',
          version: { increment: 1 },
        },
      });
      return { row: updated, executed };
    });
  }

  cancel(id: string): Promise<OrderChange | null> {
    return this.commit(async (tx) => {
      const row = await tx.order.findUnique({ where: { id } });
      if (!row || isFinal(row)) return null;
      const updated = await tx.order.update({
        where: { id },
        data: { status: 'CANCELED', version: { increment: 1 } },
      });
      return { row: updated };
    });
  }

  /**
   * Runs one change + its OrderEvent (+ its Transaction on a fill) in ONE database
   * transaction, then notifies. `change` returns null for "nothing to do": no event, no seq.
   *
   * Lesson 12: the fill and its transaction row commit together or not at all. There is no
   * moment where an order shows 0.3 filled but the history lacks the fill (or the reverse).
   */
  private commit(change: (tx: Tx) => Promise<RowChange | null>): Promise<OrderChange | null> {
    return this.serialise(async () => {
      const result = await this.prisma.$transaction(async (tx): Promise<OrderChange | null> => {
        const changed = await change(tx);
        if (!changed) return null;
        const { row, executed } = changed;
        const order = toOrderDto(row);
        const event = await tx.orderEvent.create({
          data: { orderId: row.id, type: 'ORDER_UPDATED', payload: { ...order } },
        });
        if (!executed) return { seq: Number(event.seq), order };
        // The simulator fills at the limit price. amount is exact: Decimal × Decimal.
        const txRow = await tx.transaction.create({
          data: {
            orderId: row.id,
            symbol: row.symbol,
            side: row.side,
            price: row.price,
            quantity: executed,
            amount: row.price.times(executed),
          },
        });
        return {
          seq: Number(event.seq),
          order,
          transaction: { seq: Number(txRow.seq), transaction: toTransactionDto(txRow) },
        };
      });
      if (result) for (const listener of this.listeners) listener(result);
      return result;
    });
  }

  /** Each call starts after the previous one has finished (success or failure). */
  private serialise<T>(work: () => Promise<T>): Promise<T> {
    const run = this.queue.then(work, work);
    this.queue = run.catch(() => undefined);
    return run;
  }
}

function isFinal(row: OrderRow): boolean {
  return row.status === 'FILLED' || row.status === 'CANCELED';
}
