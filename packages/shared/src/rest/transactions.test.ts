import { describe, expect, it } from 'vitest';
import { compareTransactionsNewestFirst, type Transaction } from '../protocol/transaction.js';
import { TransactionsPageSchema, TransactionsQuerySchema } from './transactions.js';

const tx = (id: string, createdAt: string): Transaction => ({
  id,
  orderId: 'o1',
  symbol: 'BTCUSDT',
  side: 'BUY',
  price: '90000',
  quantity: '0.001',
  amount: '90',
  createdAt,
});

describe('TransactionsQuerySchema', () => {
  it('defaults: limit 50, cursor mode, no cursor', () => {
    expect(TransactionsQuerySchema.parse({})).toEqual({ limit: 50, mode: 'cursor' });
  });

  it('coerces the query-string limit', () => {
    expect(TransactionsQuerySchema.parse({ limit: '20' }).limit).toBe(20);
  });

  it.each([['0'], ['101'], ['abc'], ['1.5']])('rejects limit %s', (limit) => {
    expect(TransactionsQuerySchema.safeParse({ limit }).success).toBe(false);
  });

  it('rejects an unknown mode', () => {
    expect(TransactionsQuerySchema.safeParse({ mode: 'page' }).success).toBe(false);
  });
});

describe('TransactionsPageSchema', () => {
  it('accepts the last page (no cursor)', () => {
    const page = { data: [], nextCursor: null, hasMore: false, seq: 0 };
    expect(TransactionsPageSchema.parse(page)).toEqual(page);
  });

  it('rejects a float amount', () => {
    const bad = { ...tx('a', '2026-12-02T10:00:00.000Z'), amount: 90 };
    const page = { data: [bad], nextCursor: null, hasMore: false, seq: 1 };
    expect(TransactionsPageSchema.safeParse(page).success).toBe(false);
  });
});

describe('compareTransactionsNewestFirst', () => {
  it('newer createdAt first', () => {
    const older = tx('b', '2026-12-02T10:00:00.000Z');
    const newer = tx('a', '2026-12-02T10:00:00.001Z');
    expect([older, newer].sort(compareTransactionsNewestFirst)).toEqual([newer, older]);
  });

  it('same createdAt: the larger id first (the tie-breaker)', () => {
    const t = '2026-12-02T10:00:00.000Z';
    const sorted = [tx('0a', t), tx('ff', t), tx('5c', t)].sort(compareTransactionsNewestFirst);
    expect(sorted.map((x) => x.id)).toEqual(['ff', '5c', '0a']);
  });

  it('equal rows compare as 0', () => {
    const a = tx('a', '2026-12-02T10:00:00.000Z');
    expect(compareTransactionsNewestFirst(a, { ...a })).toBe(0);
  });
});
