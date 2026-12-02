import type { Transaction } from '@fintech/shared';
import { describe, expect, it } from 'vitest';
import { tx } from './testing/transactions';
import { mergeNewestFirst } from './transaction-list';

const ids = (rows: readonly Transaction[]) => rows.map((t) => t.id);

describe('mergeNewestFirst (Lesson 12)', () => {
  it('older page goes below, live row goes on top', () => {
    const list = [tx('c', 30), tx('b', 20)];
    const older = mergeNewestFirst(list, [tx('a', 10)]);
    const live = mergeNewestFirst(older.rows, [tx('d', 40)]);
    expect(ids(live.rows)).toEqual(['d', 'c', 'b', 'a']);
  });

  it('dedupes by id: a fill seen live and again in a REST page shows once', () => {
    const list = [tx('d', 40), tx('c', 30)];
    const page = [tx('d', 40), tx('c', 30), tx('b', 20)];
    const result = mergeNewestFirst(list, page);
    expect(ids(result.rows)).toEqual(['d', 'c', 'b']);
    expect(result).toMatchObject({ added: 1, duplicates: 2 });
  });

  it('a delayed live event lands at its time, not at the top', () => {
    const result = mergeNewestFirst([tx('d', 40), tx('b', 20)], [tx('c', 30)]);
    expect(ids(result.rows)).toEqual(['d', 'c', 'b']);
  });

  it('same millisecond: larger id first, like the server', () => {
    const result = mergeNewestFirst([tx('a', 10)], [tx('z', 10), tx('m', 10)]);
    expect(ids(result.rows)).toEqual(['z', 'm', 'a']);
  });

  it('the same id twice inside incoming is kept once', () => {
    const result = mergeNewestFirst([], [tx('a', 10), tx('a', 10)]);
    expect(result).toMatchObject({ added: 1, duplicates: 1 });
  });

  it('nothing new: returns the SAME array (store sees no change, no re-render)', () => {
    const list = [tx('a', 10)];
    expect(mergeNewestFirst(list, [tx('a', 10)]).rows).toBe(list);
  });

  it('never mutates the existing array', () => {
    const list = [tx('b', 20)];
    mergeNewestFirst(list, [tx('a', 10)]);
    expect(ids(list)).toEqual(['b']);
  });
});
