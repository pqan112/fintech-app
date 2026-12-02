import { randomUUID } from 'node:crypto';
import { compareTransactionsNewestFirst, type Transaction } from '@fintech/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PrismaService } from '../prisma/prisma.service.js';
import { decodeCursor } from './cursor.js';
import { seedTransactions } from './seed-transactions.js';
import { TransactionsService } from './transactions.service.js';
import type { PaginationMode } from '@fintech/shared';

const url = process.env.TEST_DATABASE_URL;

/**
 * Lesson 12: pagination against real Postgres. Ordering, ties, the index and "what happens
 * when rows are inserted between two pages" are exactly what a mock would get wrong.
 */
describe.skipIf(!url)('TransactionsService (Postgres)', () => {
  let prisma: PrismaService;
  let service: TransactionsService;
  let orderId: string;
  /** Fake clock for inserted rows: each insert is 1 s later unless a time is given. */
  let clock: number;

  beforeAll(() => {
    prisma = new PrismaService(url!);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await prisma.$executeRawUnsafe(
      'TRUNCATE transactions, order_events, orders RESTART IDENTITY CASCADE',
    );
    service = new TransactionsService(prisma);
    const order = await prisma.order.create({
      data: { symbol: 'BTCUSDT', side: 'BUY', price: '90000', quantity: '100' },
    });
    orderId = order.id;
    clock = Date.parse('2026-12-02T10:00:00.000Z');
  });

  async function insert(n: number, at?: number): Promise<void> {
    for (let i = 0; i < n; i += 1) {
      clock += 1000;
      await prisma.transaction.create({
        data: {
          id: randomUUID(),
          orderId,
          symbol: 'BTCUSDT',
          side: 'BUY',
          price: '90000',
          quantity: '0.001',
          amount: '90',
          createdAt: new Date(at ?? clock),
        },
      });
    }
  }

  /** Follows nextCursor to the end, like infinite scroll does. Returns every page. */
  async function walk(limit: number, mode: PaginationMode = 'cursor') {
    const pages = [];
    let cursor: string | null = null;
    for (let guard = 0; guard < 100; guard += 1) {
      const page = await service.list({
        limit,
        cursor: cursor === null ? null : decodeCursor(cursor),
        mode,
      });
      pages.push(page);
      if (!page.hasMore) break;
      cursor = page.nextCursor;
    }
    return pages;
  }

  const ids = (rows: Transaction[]) => rows.map((t) => t.id);

  it('walks every row exactly once, newest first', async () => {
    await insert(23);
    const pages = await walk(5);
    expect(pages.map((p) => p.data.length)).toEqual([5, 5, 5, 5, 3]);
    const all = pages.flatMap((p) => p.data);
    expect(new Set(ids(all)).size).toBe(23);
    expect(all).toEqual([...all].sort(compareTransactionsNewestFirst));
    expect(pages.at(-1)).toMatchObject({ hasMore: false, nextCursor: null });
  });

  it('LIMIT n+1: an exact multiple ends without an empty extra page', async () => {
    await insert(10);
    const pages = await walk(5);
    expect(pages.map((p) => [p.data.length, p.hasMore])).toEqual([
      [5, true],
      [5, false],
    ]);
  });

  it('rows with the SAME createdAt: the id tie-breaker keeps pages exact', async () => {
    await insert(12, clock); // all 12 in the same millisecond
    const all = (await walk(5)).flatMap((p) => p.data);
    expect(new Set(ids(all)).size).toBe(12);
    expect(ids(all)).toEqual([...ids(all)].sort().reverse());
  });

  it('cursor: rows inserted between two pages do not shift the next page', async () => {
    await insert(10);
    const page1 = await service.list({ limit: 5, cursor: null, mode: 'cursor' });
    await insert(3); // 3 new fills arrive while the user reads page 1
    const page2 = await service.list({
      limit: 5,
      cursor: decodeCursor(page1.nextCursor!),
      mode: 'cursor',
    });
    const overlap = ids(page2.data).filter((id) => ids(page1.data).includes(id));
    expect(overlap).toEqual([]);
    expect(page2.data).toHaveLength(5);
  });

  it('offset (the bug this lesson is about): the same insert repeats rows on page 2', async () => {
    await insert(10);
    const page1 = await service.list({ limit: 5, cursor: null, mode: 'offset' });
    await insert(3);
    const page2 = await service.list({
      limit: 5,
      cursor: decodeCursor(page1.nextCursor!),
      mode: 'offset',
    });
    const overlap = ids(page2.data).filter((id) => ids(page1.data).includes(id));
    // The 3 new rows pushed everything down by 3: the last 3 rows of page 1 come back.
    expect(overlap).toEqual(ids(page1.data).slice(2));
  });

  it('later offset pages stay in offset mode (the mode lives in the cursor)', async () => {
    await insert(7);
    const page1 = await service.list({ limit: 5, cursor: null, mode: 'offset' });
    expect(decodeCursor(page1.nextCursor!)).toEqual({ kind: 'offset', offset: 5 });
  });

  it('seq = the last transactions seq, read with the page', async () => {
    await insert(4);
    const page = await service.list({ limit: 2, cursor: null, mode: 'cursor' });
    expect(page.seq).toBe(4);
  });

  it('empty table: no rows, no cursor, seq 0', async () => {
    expect(await service.list({ limit: 5, cursor: null, mode: 'cursor' })).toEqual({
      data: [],
      nextCursor: null,
      hasMore: false,
      seq: 0,
    });
  });

  it('seed: a deterministic history with ties, seq growing with time', async () => {
    let s = 42;
    const random = () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;
    const result = await seedTransactions(prisma, { orders: 40, random, now: clock });
    const rows = await prisma.transaction.findMany({
      where: { orderId: { not: orderId } },
      orderBy: { seq: 'asc' },
    });
    expect(rows).toHaveLength(result.transactions);
    const times = rows.map((r) => r.createdAt.getTime());
    expect(times).toEqual([...times].sort((a, b) => a - b));
    expect(new Set(times).size).toBeLessThan(times.length); // some fills share a millisecond
    const all = (await walk(7)).flatMap((p) => p.data);
    expect(all).toHaveLength(result.transactions);
  });
});
