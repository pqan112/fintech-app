/**
 * Lesson 09: WHEN a batch of market updates is written to the store.
 *
 *   immediate: no batching. Every frame is a store write (Lessons 07-08 behaviour), kept to
 *              compare against.
 *   frame:     once per animation frame (requestAnimationFrame, ~60/s). The screen cannot
 *              show more than that anyway. Paused while the tab is hidden.
 *   100ms / 500ms: throttling. At most 10 / 2 writes per second, whatever the message rate.
 *
 * Throttle, not debounce: a debounce waits for a quiet moment, and a market is never quiet,
 * so a debounced price would never be shown.
 */
export const FLUSH_MODES = ['immediate', 'frame', '100ms', '500ms'] as const;
export type FlushMode = (typeof FLUSH_MODES)[number];
export const DEFAULT_FLUSH_MODE: FlushMode = 'frame';

/** Asks for `run` to be called once, later. Returns a function that cancels the request. */
export type Schedule = (run: () => void) => () => void;

/** requestAnimationFrame, replaceable in tests (Node has none). */
export interface FrameApi {
  request(callback: () => void): number;
  cancel(id: number): void;
}

/** ~60 Hz with timers, for environments without requestAnimationFrame. */
const TIMER_FRAME_MS = 16;

export function browserFrameApi(): FrameApi {
  if (typeof requestAnimationFrame === 'function') {
    return {
      request: (callback) => requestAnimationFrame(() => callback()),
      cancel: (id) => cancelAnimationFrame(id),
    };
  }
  return {
    request: (callback) => setTimeout(callback, TIMER_FRAME_MS) as unknown as number,
    cancel: (id) => clearTimeout(id),
  };
}

const after =
  (ms: number): Schedule =>
  (run) => {
    const id = setTimeout(run, ms);
    return () => clearTimeout(id);
  };

/** null means "do not schedule, flush right away" (immediate). */
export function createSchedule(mode: FlushMode, frames: FrameApi): Schedule | null {
  switch (mode) {
    case 'immediate':
      return null;
    case 'frame':
      return (run) => {
        const id = frames.request(run);
        return () => frames.cancel(id);
      };
    case '100ms':
      return after(100);
    case '500ms':
      return after(500);
  }
}
