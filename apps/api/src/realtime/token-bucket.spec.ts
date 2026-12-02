import { describe, expect, it } from 'vitest';
import { TokenBucket } from './token-bucket.js';

describe('TokenBucket (Lesson 14)', () => {
  it('allows a burst up to the capacity, then refuses', () => {
    const bucket = new TokenBucket(5, 1, () => 0);
    const results = Array.from({ length: 7 }, () => bucket.take());
    expect(results).toEqual([true, true, true, true, true, false, false]);
  });

  it('refills with elapsed time (20/s → one token every 50 ms)', () => {
    let now = 0;
    const bucket = new TokenBucket(2, 20, () => now);
    bucket.take();
    bucket.take();
    expect(bucket.take()).toBe(false);
    now += 49;
    expect(bucket.take()).toBe(false);
    now += 2; // 51 ms since empty
    expect(bucket.take()).toBe(true);
  });

  it('never stores more than the capacity, however long it was idle', () => {
    let now = 0;
    const bucket = new TokenBucket(3, 100, () => now);
    now += 60_000;
    expect(bucket.available).toBe(3);
  });
});
