import { describe, expect, it, vi } from 'vitest';
import { createMetrics } from './metrics-store';

const stats = {
  sync: { gaps: 0, duplicates: 0, replays: 0, snapshots: 0, droppedBySnapshot: 0, streams: {} },
  orders: null,
  faults: { dropped: 1, delayed: 2 },
};

describe('metrics store (Lesson 07)', () => {
  it('counting frames does not notify React; publish() does, once', () => {
    const m = createMetrics();
    const listener = vi.fn();
    m.store.subscribe(listener);
    for (let i = 0; i < 1000; i++) m.countFrame();
    expect(listener).not.toHaveBeenCalled();
    expect(m.store.getSnapshot().received).toBe(0);

    m.publish(null);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(m.store.getSnapshot().received).toBe(1000);
  });

  it('publish() builds a new snapshot; the old one is left untouched', () => {
    const m = createMetrics();
    const before = m.store.getSnapshot();
    m.countFrame();
    m.publish(null);
    expect(m.store.getSnapshot()).not.toBe(before);
    expect(before.received).toBe(0);
  });

  it('rollSecond() turns counts into per-second rates', () => {
    const m = createMetrics();
    for (let i = 0; i < 7; i++) m.countFrame();
    m.countRender('Row');
    m.countRender('Row');
    m.rollSecond();
    m.countRender('Row');
    m.publish(null);
    expect(m.store.getSnapshot().msgPerSec).toBe(7);
    expect(m.store.getSnapshot().renders.Row).toEqual({ total: 3, perSec: 2 });
  });

  it('tracks the four frequencies per second (Lesson 09)', () => {
    const m = createMetrics();
    for (let i = 0; i < 1000; i++) m.countFrame();
    for (let i = 0; i < 1000; i++) m.countProcessed();
    for (let i = 0; i < 940; i++) m.countCoalesced();
    for (let i = 0; i < 60; i++) m.countStateUpdate();
    for (let i = 0; i < 60; i++) m.countAnimationFrame();
    m.countRender('A');
    m.countRender('B');
    m.countRender('B');
    m.rollSecond();
    m.countStateUpdate(); // next second: not in perSec yet
    m.publish(null);
    expect(m.store.getSnapshot().perSec).toEqual({
      network: 1000,
      processed: 1000,
      coalesced: 940,
      trimmed: 0,
      stateUpdates: 60,
      renders: 3,
      fps: 60,
    });
    expect(m.store.getSnapshot().totals.stateUpdates).toBe(61);
  });

  it('sums Profiler render time per region per second (Lesson 10)', () => {
    const m = createMetrics();
    m.countRenderTime('TradeTape', 2);
    m.countRenderTime('TradeTape', 5);
    m.rollSecond();
    m.countRenderTime('TradeTape', 100); // next second
    m.publish(null);
    expect(m.store.getSnapshot().renderTime.TradeTape).toEqual({
      msPerSec: 7,
      commitsPerSec: 2,
      maxMs: 5,
    });
    m.rollSecond();
    m.publish(null);
    expect(m.store.getSnapshot().renderTime.TradeTape?.msPerSec).toBe(100);
  });

  it('keeps the last published stats when publish(null) is called', () => {
    const m = createMetrics();
    m.publish(stats as never);
    m.publish(null);
    expect(m.store.getSnapshot().faults).toEqual({ dropped: 1, delayed: 2 });
  });

  it('reset() clears counters and snapshot', () => {
    const m = createMetrics();
    m.countFrame();
    m.countInvalid();
    m.publish(null);
    m.reset();
    m.publish(null);
    expect(m.store.getSnapshot()).toMatchObject({ received: 0, invalid: 0, renders: {} });
  });
});
