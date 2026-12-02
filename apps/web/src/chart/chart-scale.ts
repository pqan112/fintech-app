import type { Candle } from './candle-series';

/**
 * Lesson 11: pure maths between data and pixels. No canvas, no DOM: everything here is unit
 * tested, and draw-chart.ts only calls these functions.
 *
 * X axis is by candle INDEX, not by time (like TradingView): a second without any trade
 * simply has no candle, instead of leaving an empty hole.
 */

/** Zoom/scroll state. Mutated by mouse handlers, read by the render loop. */
export interface ChartView {
  /** Pixels per candle (zoom). */
  barSpacing: number;
  /** How many candles the user scrolled back from the newest one. 0 = follow live data. */
  rightOffset: number;
}

export const MIN_BAR_SPACING = 2;
export const MAX_BAR_SPACING = 40;
export const DEFAULT_VIEW: ChartView = { barSpacing: 8, rightOffset: 0 };
/** Empty space right of the newest candle, in candles (room for the last-price label). */
export const RIGHT_MARGIN_BARS = 3;

/** x of the CENTRE of candle i. Newest candle (minus rightOffset) sits RIGHT_MARGIN_BARS from the edge. */
export function indexToX(i: number, count: number, width: number, view: ChartView): number {
  const anchor = count - 1 - view.rightOffset;
  return width - (RIGHT_MARGIN_BARS + 0.5) * view.barSpacing - (anchor - i) * view.barSpacing;
}

/** Inverse of indexToX, rounded to the nearest candle (crosshair snaps to candles). */
export function xToIndex(x: number, count: number, width: number, view: ChartView): number {
  const anchor = count - 1 - view.rightOffset;
  const fromAnchor = (width - (RIGHT_MARGIN_BARS + 0.5) * view.barSpacing - x) / view.barSpacing;
  return Math.round(anchor - fromAnchor);
}

/** Indices of the candles at least partly on screen (clamped to the data). */
export function visibleRange(
  count: number,
  width: number,
  view: ChartView,
): { from: number; to: number } {
  if (count === 0) return { from: 0, to: -1 };
  const to = Math.min(count - 1, Math.floor(xToIndex(width, count, width, view)));
  const from = Math.max(0, Math.ceil(xToIndex(0, count, width, view)));
  return { from, to };
}

/** min(low) and max(high) of the visible candles, padded so candles never touch the edge. */
export function priceRange(
  candles: readonly Candle[],
  from: number,
  to: number,
): { min: number; max: number } | null {
  let min = Infinity;
  let max = -Infinity;
  for (let i = from; i <= to; i++) {
    const c = candles[i];
    if (!c) continue;
    if (c.low < min) min = c.low;
    if (c.high > max) max = c.high;
  }
  if (min === Infinity) return null;
  // A flat market (all trades at one price) would give max - min = 0 and a division by zero.
  const span = max - min || Math.max(Math.abs(max) * 0.001, 0.01);
  const pad = span * 0.08;
  return { min: min - pad, max: max + pad };
}

/** Price → y inside a pane of the given top and height (higher price = smaller y). */
export function priceToY(
  price: number,
  range: { min: number; max: number },
  top: number,
  height: number,
): number {
  return top + ((range.max - price) / (range.max - range.min)) * height;
}

export function yToPrice(
  y: number,
  range: { min: number; max: number },
  top: number,
  height: number,
): number {
  return range.max - ((y - top) / height) * (range.max - range.min);
}

/**
 * "Nice" grid steps: 1, 2 or 5 times a power of ten (0.5, 1, 2, 5, 10, 20...), so labels
 * read 90 010, 90 020, 90 030 instead of 90 013.7, 90 027.4.
 */
export function niceStep(span: number, targetTicks: number): number {
  const raw = span / Math.max(1, targetTicks);
  const power = 10 ** Math.floor(Math.log10(raw));
  const fraction = raw / power;
  const nice = fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 5 ? 5 : 10;
  return nice * power;
}

export function priceTicks(range: { min: number; max: number }, targetTicks: number): number[] {
  const step = niceStep(range.max - range.min, targetTicks);
  const ticks: number[] = [];
  for (let p = Math.ceil(range.min / step) * step; p <= range.max; p += step) {
    // Round away float noise (0.1 + 0.2 style) before it reaches a label.
    ticks.push(Number(p.toFixed(10)));
  }
  return ticks;
}

/** Every n-th candle gets a time label, so labels stay at least minGapPx apart. */
export function timeLabelEvery(barSpacing: number, minGapPx = 80): number {
  return Math.max(1, Math.ceil(minGapPx / barSpacing));
}

/** Zoom around the mouse: the candle under the cursor stays under the cursor. */
export function zoomView(
  view: ChartView,
  factor: number,
  anchorX: number,
  count: number,
  width: number,
): ChartView {
  const barSpacing = clamp(view.barSpacing * factor, MIN_BAR_SPACING, MAX_BAR_SPACING);
  // Following live data: zoom around the right edge, so the chart keeps following.
  if (barSpacing === view.barSpacing || count === 0 || view.rightOffset === 0) {
    return { ...view, barSpacing };
  }
  // Distance (in candles) from the anchor candle to the cursor changes with the spacing:
  // shift rightOffset by the difference so the candle under the cursor does not move.
  const edge = width - (RIGHT_MARGIN_BARS + 0.5) * view.barSpacing;
  const before = (edge - anchorX) / view.barSpacing;
  const after = (width - (RIGHT_MARGIN_BARS + 0.5) * barSpacing - anchorX) / barSpacing;
  return { barSpacing, rightOffset: clampOffset(view.rightOffset + before - after, count) };
}

/** Drag: moving the mouse right by dx pixels shows older candles. */
export function panView(view: ChartView, dxPx: number, count: number): ChartView {
  return { ...view, rightOffset: clampOffset(view.rightOffset + dxPx / view.barSpacing, count) };
}

function clampOffset(offset: number, count: number): number {
  return clamp(offset, 0, Math.max(0, count - 1));
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}
