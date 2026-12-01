import { describe, expect, it } from 'vitest';
import { RingBuffer } from './ring-buffer.js';

describe('RingBuffer', () => {
  it('keeps items in insertion order while not full', () => {
    const buffer = new RingBuffer<number>(3);
    buffer.push(1);
    buffer.push(2);
    expect(buffer.size).toBe(2);
    expect(buffer.sliceFrom(0)).toEqual([1, 2]);
  });

  it('overwrites the oldest item once full', () => {
    const buffer = new RingBuffer<number>(3);
    for (let i = 1; i <= 5; i++) buffer.push(i);
    expect(buffer.size).toBe(3);
    expect(buffer.sliceFrom(0)).toEqual([3, 4, 5]);
    expect(buffer.at(0)).toBe(3);
    expect(buffer.at(2)).toBe(5);
    expect(buffer.at(3)).toBeUndefined();
  });

  it('slices from an index (0 = oldest)', () => {
    const buffer = new RingBuffer<string>(4);
    for (const s of ['a', 'b', 'c', 'd', 'e', 'f']) buffer.push(s);
    expect(buffer.sliceFrom(2)).toEqual(['e', 'f']);
    expect(buffer.sliceFrom(4)).toEqual([]);
    expect(buffer.sliceFrom(-1)).toEqual(['c', 'd', 'e', 'f']);
  });

  it('rejects a capacity that is not a positive integer', () => {
    expect(() => new RingBuffer(0)).toThrow(RangeError);
    expect(() => new RingBuffer(1.5)).toThrow(RangeError);
  });
});
