import { describe, expect, it } from 'vitest';
import type { Candle } from './candle-series';
import { DEFAULT_VIEW } from './chart-scale';
import { drawChart, formatTime, type ChartFrame } from './draw-chart';

/** A CanvasRenderingContext2D that only records method calls (Node has no canvas). */
function recordingContext() {
  const calls: string[] = [];
  const ctx = new Proxy(
    {},
    {
      get: (_t, prop: string) =>
        prop === 'measureText'
          ? (text: string) => ({ width: text.length * 6 })
          : () => void calls.push(prop),
      set: () => true,
    },
  ) as unknown as CanvasRenderingContext2D;
  return { ctx, calls };
}

const candles: Candle[] = Array.from({ length: 300 }, (_, i) => ({
  time: i * 1000,
  open: 100 + (i % 7),
  high: 110 + (i % 7),
  low: 95,
  close: 100 + ((i * 3) % 11),
  volume: 1 + (i % 5),
  trades: 3,
}));

const frame = (patch: Partial<ChartFrame> = {}): ChartFrame => ({
  width: 800,
  height: 400,
  dpr: 2,
  candles,
  view: DEFAULT_VIEW,
  type: 'candles',
  timeframe: '1s',
  crosshair: null,
  ...patch,
});

describe('drawChart (Lesson 11, smoke)', () => {
  it('draws candles with a FIXED number of fill() calls, whatever the candle count', () => {
    const { ctx, calls } = recordingContext();
    drawChart(ctx, frame());
    // 2 volume paths + 2 body paths (up/down): one fill per colour, not one per candle.
    expect(calls.filter((c) => c === 'fill')).toHaveLength(4);
    expect(calls[0]).toBe('setTransform'); // dpr scaling first
  });

  it('only visits visible candles: rect() count is bounded by the width, not the data', () => {
    const { ctx, calls } = recordingContext();
    drawChart(ctx, frame());
    const visible = Math.ceil(800 / DEFAULT_VIEW.barSpacing);
    // one body rect + one volume rect per visible candle, plus a few labels/clip.
    expect(calls.filter((c) => c === 'rect').length).toBeLessThan(visible * 2 + 5);
  });

  it('handles no data, line mode and a crosshair without throwing', () => {
    const { ctx, calls } = recordingContext();
    drawChart(ctx, frame({ candles: [] }));
    expect(calls).toContain('fillText'); // "Waiting for trades…"
    expect(() =>
      drawChart(ctx, frame({ type: 'line', crosshair: { x: 300, y: 150 } })),
    ).not.toThrow();
    expect(() =>
      drawChart(
        ctx,
        frame({ view: { barSpacing: 40, rightOffset: 250 }, crosshair: { x: 5, y: 5 } }),
      ),
    ).not.toThrow();
  });

  it('formats axis time per timeframe', () => {
    const t = new Date(2026, 11, 2, 9, 5, 7).getTime();
    expect(formatTime(t, '1s')).toBe('09:05:07');
    expect(formatTime(t, '5m')).toBe('09:05');
  });
});
