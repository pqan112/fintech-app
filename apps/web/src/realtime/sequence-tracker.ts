/**
 * Lesson 05: remembers the last APPLIED seq of each stream and classifies the next one.
 *
 *   last applied 102:   103 → in-order     102 / 90 → duplicate (ignore)     105 → GAP (103, 104 lost)
 *
 * Pure bookkeeping: no sockets, no timers, no React. check() never changes anything, only
 * advance() does, so the caller decides what "applied" means (e.g. not while recovering).
 */
export type SeqVerdict =
  /** Nothing known about this stream yet: accept as the starting point. */
  | { kind: 'first' }
  | { kind: 'in-order' }
  /** Already applied (or older). Applying it again could double-count, so drop it. */
  | { kind: 'duplicate'; expected: number; received: number }
  /** Frames between expected and received are missing. */
  | { kind: 'gap'; expected: number; received: number };

export class SequenceTracker {
  private readonly last = new Map<string, number>();

  lastSeq(stream: string): number | undefined {
    return this.last.get(stream);
  }

  check(stream: string, seq: number): SeqVerdict {
    const last = this.last.get(stream);
    if (last === undefined) return { kind: 'first' };
    const expected = last + 1;
    if (seq === expected) return { kind: 'in-order' };
    if (seq < expected) return { kind: 'duplicate', expected, received: seq };
    return { kind: 'gap', expected, received: seq };
  }

  /** Marks seq as applied. Also used by a snapshot: "everything up to seq is in". */
  advance(stream: string, seq: number): void {
    this.last.set(stream, seq);
  }

  /** Forget one stream (unsubscribed) or all of them (server restarted). */
  reset(stream?: string): void {
    if (stream === undefined) this.last.clear();
    else this.last.delete(stream);
  }
}
