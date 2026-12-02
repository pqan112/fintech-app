import { describe, expect, it } from 'vitest';
import { fakeFrames } from '../realtime/testing/fake-frames';
import { startRenderLoop } from './render-loop';

function setup(skipClean = true) {
  const frames = fakeFrames();
  let version = 0;
  let drawnVersion = -1;
  let skip = skipClean;
  const stats = { draws: 0, skips: 0, ms: [] as number[] };
  let clock = 0;
  const stop = startRenderLoop({
    frames: frames.api,
    isDirty: () => drawnVersion !== version,
    draw: () => {
      drawnVersion = version;
      clock += 3; // pretend drawing takes 3 ms
    },
    skipCleanFrames: () => skip,
    onDraw: (ms) => {
      stats.draws++;
      stats.ms.push(ms);
    },
    onSkip: () => stats.skips++,
    now: () => clock,
  });
  return {
    frames,
    stats,
    stop,
    change: () => version++,
    setSkip: (v: boolean) => (skip = v),
  };
}

describe('startRenderLoop (Lesson 11)', () => {
  it('draws on the first frame, then only when something changed', () => {
    const t = setup();
    t.frames.runFrame(); // first frame: never drawn → dirty
    t.frames.runFrame();
    t.frames.runFrame();
    expect(t.stats).toMatchObject({ draws: 1, skips: 2 });
    t.change();
    t.frames.runFrame();
    expect(t.stats.draws).toBe(2);
    t.stop();
  });

  it('many changes between two frames cost ONE draw (data rate ≠ draw rate)', () => {
    const t = setup();
    t.frames.runFrame();
    for (let i = 0; i < 1000; i++) t.change();
    t.frames.runFrame();
    expect(t.stats.draws).toBe(2);
    t.stop();
  });

  it('with skipping off, every frame draws (the wasteful baseline)', () => {
    const t = setup(false);
    for (let i = 0; i < 5; i++) t.frames.runFrame();
    expect(t.stats).toMatchObject({ draws: 5, skips: 0 });
    t.setSkip(true); // read every frame: takes effect on the next one
    t.frames.runFrame();
    expect(t.stats.skips).toBe(1);
    t.stop();
  });

  it('measures each draw', () => {
    const t = setup();
    t.frames.runFrame();
    expect(t.stats.ms).toEqual([3]);
    t.stop();
  });

  it('stop() cancels the pending frame: nothing runs after unmount', () => {
    const t = setup();
    t.frames.runFrame();
    expect(t.frames.pending()).toBe(1);
    t.stop();
    expect(t.frames.pending()).toBe(0);
    t.change();
    t.frames.runFrame();
    expect(t.stats.draws).toBe(1);
  });
});
