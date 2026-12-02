import type { FrameApi } from '../flush-scheduler';

/** A requestAnimationFrame you drive by hand: runFrame() is "the browser painted a frame". */
export function fakeFrames() {
  let next = 1;
  const callbacks = new Map<number, () => void>();
  const api: FrameApi = {
    request: (cb) => {
      callbacks.set(next, cb);
      return next++;
    },
    cancel: (id) => void callbacks.delete(id),
  };
  const runFrame = () => {
    const due = [...callbacks.values()];
    callbacks.clear();
    for (const cb of due) cb();
  };
  return { api, runFrame, pending: () => callbacks.size };
}
