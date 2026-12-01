import { describe, expect, it } from 'vitest';
import { formatTicks, randomInt } from './price-math.js';
import { seededRandom } from './random.js';

describe('formatTicks', () => {
  it.each([
    [9_000_001, 2, '90000.01'],
    [5, 2, '0.05'],
    [0, 2, '0.00'],
    [100, 2, '1.00'],
    [1, 4, '0.0001'],
    [42, 0, '42'],
  ])('%i ticks with %i decimals -> %s', (ticks, decimals, expected) => {
    expect(formatTicks(ticks, decimals)).toBe(expected);
  });

  it('rejects negative or fractional ticks instead of printing a wrong price', () => {
    expect(() => formatTicks(-1, 2)).toThrow(RangeError);
    expect(() => formatTicks(1.5, 2)).toThrow(RangeError);
  });

  it('integer ticks stay exact where float math drifts', () => {
    // 0.1 + 0.2 as floats is 0.30000000000000004; as ticks it is 10 + 20 = 30.
    expect(formatTicks(10 + 20, 2)).toBe('0.30');
  });
});

describe('randomInt', () => {
  it('stays within [min, max] inclusive', () => {
    const random = seededRandom(1);
    const seen = new Set<number>();
    for (let i = 0; i < 1000; i++) seen.add(randomInt(random, -2, 2));
    expect([...seen].sort()).toEqual([-1, -2, 0, 1, 2].sort());
  });
});
