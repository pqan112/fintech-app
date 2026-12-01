/**
 * Lesson 05: fixed-size FIFO. When full, push() overwrites the OLDEST item.
 *
 *   capacity 4:  [1 2 3 4]  push 5 → [5 2 3 4] with start moved to "2" → reads as 2 3 4 5
 *
 * Memory stays bounded however long the server runs, and push is O(1) (no shifting, unlike
 * Array.shift()). The price: history older than `capacity` items is gone.
 */
export class RingBuffer<T> {
  private readonly items: Array<T | undefined>;
  /** Index of the oldest item in `items`. */
  private start = 0;
  private count = 0;

  constructor(readonly capacity: number) {
    if (!Number.isInteger(capacity) || capacity < 1) {
      throw new RangeError(`capacity must be a positive integer, got ${capacity}`);
    }
    this.items = new Array<T | undefined>(capacity);
  }

  get size(): number {
    return this.count;
  }

  push(item: T): void {
    const end = (this.start + this.count) % this.capacity;
    this.items[end] = item;
    if (this.count < this.capacity) this.count += 1;
    else this.start = (this.start + 1) % this.capacity; // full: we just overwrote the oldest
  }

  /** Index 0 is the oldest item. */
  at(index: number): T | undefined {
    if (!Number.isInteger(index) || index < 0 || index >= this.count) return undefined;
    return this.items[(this.start + index) % this.capacity];
  }

  /** Items from `index` (0 = oldest) to the newest, in order. */
  sliceFrom(index: number): T[] {
    const out: T[] = [];
    for (let i = Math.max(0, index); i < this.count; i++) out.push(this.at(i) as T);
    return out;
  }
}
