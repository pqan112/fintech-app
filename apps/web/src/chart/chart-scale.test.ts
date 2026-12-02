import { describe, expect, it } from 'vitest';
import type { Candle } from './candle-series';
import {
  DEFAULT_VIEW,
  indexToX,
  MAX_BAR_SPACING,
  niceStep,
  panView,
  priceRange,
  priceTicks,
  priceToY,
  RIGHT_MARGIN_BARS,
  visibleRange,
  xToIndex,
  yToPrice,
  zoomView,
} from './chart-scale';

const candle = (low: number, high: number): Candle => ({
  time: 0,
  open: low,
  high,
  low,
  close: high,
  volume: 1,
  trades: 1,
});

describe('chart-scale (Lesson 11)', () => {
  const view = { barSpacing: 10, rightOffset: 0 };

  it('puts the newest candle RIGHT_MARGIN_BARS from the right edge', () => {
    expect(indexToX(99, 100, 500, view)).toBe(500 - (RIGHT_MARGIN_BARS + 0.5) * 10);
    expect(indexToX(98, 100, 500, view)).toBe(indexToX(99, 100, 500, view) - 10);
  });

  it('xToIndex is the inverse of indexToX (snapped to a candle)', () => {
    for (const i of [50, 80, 99]) {
      expect(xToIndex(indexToX(i, 100, 500, view) + 3, 100, 500, view)).toBe(i);
    }
  });

  it('visibleRange only covers candles on screen', () => {
    // 500 px / 10 px = 50 candles wide, minus the right margin.
    const r = visibleRange(1000, 500, view);
    expect(r.to).toBe(999);
    expect(r.to - r.from).toBeLessThan(50);
    expect(visibleRange(0, 500, view)).toEqual({ from: 0, to: -1 });
  });

  it('scrolling back moves the visible window to older candles', () => {
    // Anchor candle 899 sits at the margin; the 3.5-bar margin then shows 900..903.
    expect(visibleRange(1000, 500, { barSpacing: 10, rightOffset: 100 }).to).toBe(
      899 + RIGHT_MARGIN_BARS + 1,
    );
  });

  it('pads the price range and survives a flat market', () => {
    const r = priceRange([candle(100, 110), candle(95, 105)], 0, 1)!;
    expect(r.min).toBeLessThan(95);
    expect(r.max).toBeGreaterThan(110);
    const flat = priceRange([candle(100, 100)], 0, 0)!;
    expect(flat.max).toBeGreaterThan(flat.min); // no division by zero in priceToY
  });

  it('priceToY / yToPrice: higher price is higher on screen', () => {
    const range = { min: 100, max: 200 };
    expect(priceToY(200, range, 0, 100)).toBe(0);
    expect(priceToY(100, range, 0, 100)).toBe(100);
    expect(yToPrice(25, range, 0, 100)).toBe(175);
  });

  it('niceStep picks 1, 2 or 5 times a power of ten', () => {
    expect(niceStep(100, 10)).toBe(10);
    expect(niceStep(37, 5)).toBe(10);
    expect(niceStep(0.9, 5)).toBe(0.2);
    // span 44 / 5 ticks = 8.8 → step 10.
    expect(priceTicks({ min: 90_003, max: 90_047 }, 5)).toEqual([90_010, 90_020, 90_030, 90_040]);
  });

  it('zoom keeps following live data at the right edge', () => {
    const z = zoomView(DEFAULT_VIEW, 2, 100, 500, 600);
    expect(z).toEqual({ barSpacing: DEFAULT_VIEW.barSpacing * 2, rightOffset: 0 });
    expect(zoomView(DEFAULT_VIEW, 100, 100, 500, 600).barSpacing).toBe(MAX_BAR_SPACING);
  });

  it('zoom while scrolled back keeps the candle under the cursor in place', () => {
    const v = { barSpacing: 10, rightOffset: 50 };
    const cursorX = 200;
    const before = xToIndex(cursorX, 500, 600, v);
    const z = zoomView(v, 1.5, cursorX, 500, 600);
    expect(xToIndex(cursorX, 500, 600, z)).toBe(before);
  });

  it('pan: dragging right shows older candles, clamped to the data', () => {
    expect(panView(view, 30, 100).rightOffset).toBe(3);
    expect(panView(view, -30, 100).rightOffset).toBe(0);
    expect(panView(view, 100_000, 100).rightOffset).toBe(99);
  });
});
