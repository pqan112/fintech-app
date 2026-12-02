import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSchedule } from './flush-scheduler';
import { fakeFrames } from './testing/fake-frames';

describe('createSchedule (Lesson 09)', () => {
  afterEach(() => vi.useRealTimers());

  it('immediate means "no schedule": the batcher flushes on every add', () => {
    expect(createSchedule('immediate', fakeFrames().api)).toBeNull();
  });

  it('frame runs on the next animation frame, and can be cancelled', () => {
    const frames = fakeFrames();
    const schedule = createSchedule('frame', frames.api)!;
    const run = vi.fn();
    schedule(run);
    expect(run).not.toHaveBeenCalled();
    frames.runFrame();
    expect(run).toHaveBeenCalledTimes(1);

    const cancel = schedule(run);
    cancel();
    frames.runFrame();
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('100ms / 500ms are throttles: run once after the interval', () => {
    vi.useFakeTimers();
    const run = vi.fn();
    createSchedule('500ms', fakeFrames().api)!(run);
    vi.advanceTimersByTime(499);
    expect(run).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(run).toHaveBeenCalledTimes(1);
  });
});
