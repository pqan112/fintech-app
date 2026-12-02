import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PrismaService } from '../prisma/prisma.service.js';
import { OrdersService, type OrderChange } from './orders.service.js';

const url = process.env.TEST_DATABASE_URL;

/**
 * Lesson 06: integration test against real Postgres (database fintech_test, see
 * vitest.global-setup.ts). Transactions, isolation levels and sequences are exactly the
 * things a mock would get wrong, so this one is not mocked.
 */
describe.skipIf(!url)('OrdersService (Postgres)', () => {
  let prisma: PrismaService;
  let service: OrdersService;
  let published: OrderChange[];

  beforeAll(() => {
    prisma = new PrismaService(url!);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    // RESTART IDENTITY: seq starts again at 1, so tests can assert exact numbers.
    await prisma.$executeRawUnsafe(
      'TRUNCATE transactions, order_events, orders RESTART IDENTITY CASCADE',
    );
    service = new OrdersService(prisma);
    published = [];
    service.onChange((change) => published.push(change));
  });

  const btcBuy = { symbol: 'BTCUSDT', side: 'BUY', price: '90000.5', quantity: '0.3' } as const;

  it('createOrder writes the order AND an event, and publishes it with that seq', async () => {
    const change = await service.createOrder(btcBuy);
    expect(change).toMatchObject({
      seq: 1,
      order: { ...btcBuy, filledQuantity: '0', status: 'NEW', version: 1 },
    });
    expect(published).toEqual([change]);
    const events = await prisma.orderEvent.findMany();
    expect(events).toHaveLength(1);
    expect(events[0]!.payload).toEqual(change!.order); // the event stores what was published
  });

  it('fills partially, then fully; versions go up; decimals stay exact', async () => {
    const created = (await service.createOrder(btcBuy))!;
    const partial = await service.fill(created.order.id, '0.1');
    expect(partial?.order).toMatchObject({
      filledQuantity: '0.1',
      status: 'PARTIALLY_FILLED',
      version: 2,
    });
    const full = await service.fill(created.order.id, '0.2'); // 0.1 + 0.2 must be exactly 0.3
    expect(full?.order).toMatchObject({ filledQuantity: '0.3', status: 'FILLED', version: 3 });
    expect(published.map((c) => c.seq)).toEqual([1, 2, 3]);
  });

  it('Lesson 12: a fill writes a transaction in the same commit; create/cancel do not', async () => {
    const created = (await service.createOrder(btcBuy))!;
    expect(created.transaction).toBeUndefined();
    const first = (await service.fill(created.order.id, '0.1'))!;
    const second = (await service.fill(created.order.id, '5'))!; // capped at the 0.2 left
    expect(first.transaction).toMatchObject({
      seq: 1,
      transaction: {
        orderId: created.order.id,
        price: '90000.5',
        quantity: '0.1',
        amount: '9000.05',
      },
    });
    expect(second.transaction).toMatchObject({ seq: 2, transaction: { quantity: '0.2' } });
    expect(await prisma.transaction.count()).toBe(2);
    expect(published.filter((c) => c.transaction).map((c) => c.transaction!.seq)).toEqual([1, 2]);
  });

  it('never fills above the quantity', async () => {
    const created = (await service.createOrder(btcBuy))!;
    const change = await service.fill(created.order.id, '5');
    expect(change?.order).toMatchObject({ filledQuantity: '0.3', status: 'FILLED' });
  });

  it('a final order does not change: no event, no seq used', async () => {
    const created = (await service.createOrder(btcBuy))!;
    await service.cancel(created.order.id);
    expect(await service.fill(created.order.id, '0.1')).toBeNull();
    expect(await service.cancel(created.order.id)).toBeNull();
    expect(published.map((c) => c.order.status)).toEqual(['NEW', 'CANCELED']);
    expect(await prisma.orderEvent.count()).toBe(2);
  });

  it('snapshot: newest first, with the seq of the last change', async () => {
    const a = (await service.createOrder(btcBuy))!;
    const b = (await service.createOrder({ ...btcBuy, symbol: 'ETHUSDT', price: '3000' }))!;
    await service.fill(a.order.id, '0.1');
    const snapshot = await service.snapshot();
    expect(snapshot.seq).toBe(3);
    expect(snapshot.orders.map((o) => o.id)).toEqual([b.order.id, a.order.id]);
    expect(snapshot.orders[1]).toMatchObject({ version: 2, filledQuantity: '0.1' });
  });

  it('empty database: seq 0, no orders', async () => {
    expect(await service.snapshot()).toEqual({ seq: 0, orders: [] });
  });

  it('concurrent writes are published in seq order, without holes', async () => {
    const created = (await service.createOrder(btcBuy))!;
    await Promise.all([
      ...Array.from({ length: 10 }, () => service.createOrder(btcBuy)),
      ...Array.from({ length: 5 }, () => service.fill(created.order.id, '0.01')),
    ]);
    expect(published.map((c) => c.seq)).toEqual(Array.from({ length: 16 }, (_, i) => i + 1));
  });

  it('a snapshot taken during writes is consistent: it contains exactly the changes 1..seq', async () => {
    const created = (await service.createOrder(btcBuy))!;
    const writes = Array.from({ length: 20 }, (_, i) =>
      i % 2 ? service.createOrder(btcBuy) : service.fill(created.order.id, '0.001'),
    );
    const snapshots = await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        new Promise((r) => setTimeout(r, i * 3)).then(() => service.snapshot(1000)),
      ),
    );
    await Promise.all(writes);

    for (const snapshot of snapshots) {
      // Replaying the published changes up to snapshot.seq must give exactly the snapshot.
      const expected = new Map<string, number>();
      for (const change of published) {
        if (change.seq <= snapshot.seq) expected.set(change.order.id, change.order.version);
      }
      const actual = new Map(snapshot.orders.map((o) => [o.id, o.version]));
      expect(actual).toEqual(expected);
    }
  });
});
