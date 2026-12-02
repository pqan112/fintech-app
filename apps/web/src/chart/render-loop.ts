import type { FrameApi } from '../realtime/flush-scheduler';

export interface RenderLoopOptions {
  frames: FrameApi;
  /** True when something visible changed since the last draw (new trade, zoom, hover...). */
  isDirty: () => boolean;
  /** Draws one frame. Must record what it drew, so isDirty() turns false afterwards. */
  draw: () => void;
  /** Read EVERY frame (cheap getter), so a debug toggle takes effect on the next frame. */
  skipCleanFrames: () => boolean;
  onDraw?: (ms: number) => void;
  onSkip?: () => void;
  /** performance.now, replaceable in tests. */
  now?: () => number;
}

/**
 * Lesson 11: the chart's own requestAnimationFrame loop.
 *
 *   rAF callback (≤ 60/s) ─► dirty? ── no ──► skip (≈ 0.001 ms)
 *                                   └─ yes ─► draw() on the canvas, measure ms
 *
 * Data arrives at network speed (up to 1000 trades/s) and only mutates CandleSeries.
 * Drawing happens here, at most once per screen refresh, whatever the message rate:
 * 1000 trades between two frames cost ONE draw.
 *
 * Skipping clean frames matters at 1 msg/s: without it the canvas is redrawn 60 times per
 * second to show the same picture (battery, CPU, and less budget left for React).
 *
 * Returns stop(). Called on unmount: a loop left running keeps a detached canvas alive and
 * burns CPU forever.
 */
export function startRenderLoop(options: RenderLoopOptions): () => void {
  const now = options.now ?? (() => performance.now());
  let running = true;
  let id = 0;
  const frame = () => {
    if (!running) return;
    if (!options.skipCleanFrames() || options.isDirty()) {
      const start = now();
      options.draw();
      options.onDraw?.(now() - start);
    } else {
      options.onSkip?.();
    }
    // Ask for the NEXT frame after this one: rAF is one-shot, not an interval.
    id = options.frames.request(frame);
  };
  id = options.frames.request(frame);
  return () => {
    running = false;
    options.frames.cancel(id);
  };
}
