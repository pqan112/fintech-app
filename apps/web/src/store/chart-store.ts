import { create } from 'zustand';

/** Busy work added to every chart draw when "Heavy draw" is on: more than a 16.7 ms frame. */
export const HEAVY_DRAW_MS = 20;

export interface ChartDebugState {
  /** Lesson 11: skip the draw when nothing changed (dirty flag). Off = redraw every frame. */
  skipCleanFrames: boolean;
  /** Lesson 11: blow the frame budget on purpose, to watch FPS fall. */
  heavyDraw: boolean;
}

/**
 * Lesson 11: chart debug switches. Components read them with a selector; the rAF loop reads
 * them with getState() once per frame (no subscription, no render).
 */
export const useChartStore = create<ChartDebugState>()(() => ({
  skipCleanFrames: true,
  heavyDraw: false,
}));

export const chartActions = {
  toggle: (key: keyof ChartDebugState) => useChartStore.setState((s) => ({ [key]: !s[key] })),
};
