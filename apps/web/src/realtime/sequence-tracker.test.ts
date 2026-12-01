import { describe, expect, it } from 'vitest';
import { SequenceTracker } from './sequence-tracker';

const S = 'market:BTCUSDT';

describe('SequenceTracker', () => {
  it('accepts the first seq of an unknown stream as the starting point', () => {
    const t = new SequenceTracker();
    expect(t.check(S, 101)).toEqual({ kind: 'first' });
  });

  it('101, 102, 104 → "expected 103, received 104": gap', () => {
    const t = new SequenceTracker();
    t.advance(S, 101);
    expect(t.check(S, 102)).toEqual({ kind: 'in-order' });
    t.advance(S, 102);
    expect(t.check(S, 104)).toEqual({ kind: 'gap', expected: 103, received: 104 });
  });

  it('flags a repeated or older seq as duplicate', () => {
    const t = new SequenceTracker();
    t.advance(S, 102);
    expect(t.check(S, 102)).toEqual({ kind: 'duplicate', expected: 103, received: 102 });
    expect(t.check(S, 7)).toMatchObject({ kind: 'duplicate' });
  });

  it('check() does not change state; advance() does', () => {
    const t = new SequenceTracker();
    t.advance(S, 1);
    t.check(S, 5);
    expect(t.lastSeq(S)).toBe(1);
    t.advance(S, 5);
    expect(t.check(S, 6)).toEqual({ kind: 'in-order' });
  });

  it('keeps streams independent', () => {
    const t = new SequenceTracker();
    t.advance(S, 500);
    t.advance('market:ETHUSDT', 3);
    expect(t.check('market:ETHUSDT', 4)).toEqual({ kind: 'in-order' });
    expect(t.check(S, 4)).toMatchObject({ kind: 'duplicate' });
  });

  it('reset forgets one stream or all', () => {
    const t = new SequenceTracker();
    t.advance(S, 10);
    t.advance('market:ETHUSDT', 10);
    t.reset(S);
    expect(t.check(S, 1)).toEqual({ kind: 'first' });
    expect(t.check('market:ETHUSDT', 1)).toMatchObject({ kind: 'duplicate' });
    t.reset();
    expect(t.check('market:ETHUSDT', 1)).toEqual({ kind: 'first' });
  });
});
