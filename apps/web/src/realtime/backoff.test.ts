import { describe, expect, it } from 'vitest';
import { backoffCeiling, backoffDelay, DEFAULT_BACKOFF } from './backoff';

describe('backoff', () => {
  it('doubles the ceiling per attempt: 500, 1000, 2000, 4000 ...', () => {
    expect([0, 1, 2, 3, 4].map((n) => backoffCeiling(n))).toEqual([500, 1000, 2000, 4000, 8000]);
  });

  it('never exceeds maxMs, even for huge attempt numbers', () => {
    expect(backoffCeiling(6)).toBe(30_000); // 500 × 64 = 32 000 → capped
    expect(backoffCeiling(5000)).toBe(DEFAULT_BACKOFF.maxMs);
  });

  it('full jitter: delay is random() × ceiling, so it stays in [0, ceiling)', () => {
    expect(backoffDelay(3, DEFAULT_BACKOFF, () => 0)).toBe(0);
    expect(backoffDelay(3, DEFAULT_BACKOFF, () => 0.5)).toBe(2000);
    expect(backoffDelay(3, DEFAULT_BACKOFF, () => 0.999_999)).toBe(3999);
  });

  it('spreads many clients over the window instead of one spike', () => {
    // 1000 clients, all at attempt 4 (ceiling 8000 ms). Count them per 1-second bucket.
    const buckets = new Array<number>(8).fill(0);
    for (let i = 0; i < 1000; i++) buckets[Math.floor(backoffDelay(4) / 1000)]! += 1;
    // Without jitter all 1000 would land in the same bucket.
    for (const count of buckets) expect(count).toBeLessThan(250);
  });
});
