import type { FrameApi } from './flush-scheduler';

/**
 * Lesson 09: counts animation frames, to show the 4th frequency (what the screen can draw).
 * One requestAnimationFrame callback per frame, doing one addition: far inside the 16.7 ms
 * frame budget. FPS = frames counted in the last second (metrics.rollSecond).
 *
 * Returns stop(). A loop left running after dispose would keep the page busy forever.
 */
export function startFrameCounter(frames: FrameApi, onFrame: () => void): () => void {
  let id = 0;
  let running = true;
  const tick = () => {
    if (!running) return;
    onFrame();
    id = frames.request(tick);
  };
  id = frames.request(tick);
  return () => {
    running = false;
    frames.cancel(id);
  };
}
