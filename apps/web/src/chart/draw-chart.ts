import type { Candle } from './candle-series';
import {
  indexToX,
  priceRange,
  priceTicks,
  priceToY,
  timeLabelEvery,
  visibleRange,
  xToIndex,
  yToPrice,
  type ChartView,
} from './chart-scale';
import type { Timeframe } from './timeframes';

export type ChartType = 'candles' | 'line';

/** Everything one frame needs. Built by ChartWidget each draw; no React state involved. */
export interface ChartFrame {
  /** CSS pixels. The canvas backing store is width × dpr. */
  width: number;
  height: number;
  dpr: number;
  candles: readonly Candle[];
  view: ChartView;
  type: ChartType;
  timeframe: Timeframe;
  /** Mouse position in CSS pixels, null when the mouse is outside. */
  crosshair: { x: number; y: number } | null;
}

export const PRICE_AXIS_WIDTH = 76;
export const TIME_AXIS_HEIGHT = 24;

const COLORS = {
  background: '#0b0e11',
  grid: '#1e2329',
  axisText: '#848e9c',
  up: '#0ecb81',
  down: '#f6465d',
  upVolume: '#0ecb8155',
  downVolume: '#f6465d55',
  line: '#f0b90b',
  crosshair: '#5e6673',
  labelBg: '#2b3139',
  text: '#eaecef',
};
const FONT = '11px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';

/**
 * Lesson 11: draws one complete frame. Called by the rAF loop, never by React.
 *
 * Canvas is "immediate mode": nothing is kept between frames, so every draw clears and
 * repaints everything. That is why the loop skips frames where nothing changed.
 *
 * Cost control inside one draw:
 *  - only the visible candles are visited (visibleRange), not the 3600 kept;
 *  - one path per colour: all green bodies in one fill(), all red in another. Changing
 *    fillStyle and calling fill() per candle is far slower than building one big path.
 */
export function drawChart(ctx: CanvasRenderingContext2D, f: ChartFrame): void {
  const plotW = Math.max(0, f.width - PRICE_AXIS_WIDTH);
  const plotH = Math.max(0, f.height - TIME_AXIS_HEIGHT);
  // Price pane on top, volume in the bottom 20%, overlapping like TradingView's default.
  const pricePane = { top: 24, height: plotH * 0.78 - 24 };
  const volumePane = { top: plotH * 0.8, height: plotH * 0.2 };

  // Draw in CSS pixels; the transform maps them onto the dpr-scaled backing store (sharp on Retina).
  ctx.setTransform(f.dpr, 0, 0, f.dpr, 0, 0);
  ctx.fillStyle = COLORS.background;
  ctx.fillRect(0, 0, f.width, f.height);
  ctx.font = FONT;
  ctx.textBaseline = 'middle';

  const count = f.candles.length;
  if (count === 0) {
    ctx.fillStyle = COLORS.axisText;
    ctx.fillText('Waiting for trades… (subscribe to the symbol)', 12, f.height / 2);
    return;
  }

  const { from, to } = visibleRange(count, plotW, f.view);
  const range = priceRange(f.candles, from, to);
  if (!range) return;
  let maxVolume = 0;
  for (let i = from; i <= to; i++) maxVolume = Math.max(maxVolume, f.candles[i]?.volume ?? 0);

  const x = (i: number) => indexToX(i, count, plotW, f.view);
  const y = (price: number) => priceToY(price, range, pricePane.top, pricePane.height);

  // --- grid + price axis labels ---
  ctx.strokeStyle = COLORS.grid;
  ctx.lineWidth = 1;
  ctx.beginPath();
  const ticks = priceTicks(range, Math.max(2, Math.floor(pricePane.height / 50)));
  for (const p of ticks) {
    const py = crisp(y(p));
    ctx.moveTo(0, py);
    ctx.lineTo(plotW, py);
  }
  const every = timeLabelEvery(f.view.barSpacing);
  for (let i = from; i <= to; i++) {
    if (i % every !== 0) continue;
    const px = crisp(x(i));
    ctx.moveTo(px, 0);
    ctx.lineTo(px, plotH);
  }
  ctx.stroke();

  ctx.fillStyle = COLORS.axisText;
  ctx.textAlign = 'left';
  for (const p of ticks) ctx.fillText(formatPrice(p), plotW + 6, y(p));
  ctx.textAlign = 'center';
  for (let i = from; i <= to; i++) {
    const c = f.candles[i];
    if (!c || i % every !== 0) continue;
    ctx.fillText(formatTime(c.time, f.timeframe), x(i), plotH + TIME_AXIS_HEIGHT / 2);
  }

  // --- series, clipped to the plot area ---
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, plotW, plotH);
  ctx.clip();

  const bodyW = Math.max(1, Math.floor(f.view.barSpacing * 0.7));
  // Volume bars: two paths (up / down).
  for (const up of [true, false]) {
    ctx.beginPath();
    for (let i = from; i <= to; i++) {
      const c = f.candles[i];
      if (!c) continue;
      if (c.close >= c.open !== up) continue;
      const h = maxVolume > 0 ? (c.volume / maxVolume) * volumePane.height : 0;
      ctx.rect(Math.round(x(i) - bodyW / 2), volumePane.top + volumePane.height - h, bodyW, h);
    }
    ctx.fillStyle = up ? COLORS.upVolume : COLORS.downVolume;
    ctx.fill();
  }

  if (f.type === 'candles') {
    for (const up of [true, false]) {
      const color = up ? COLORS.up : COLORS.down;
      // Wicks: high-low line.
      ctx.beginPath();
      for (let i = from; i <= to; i++) {
        const c = f.candles[i];
        if (!c) continue;
        if (c.close >= c.open !== up) continue;
        const px = crisp(x(i));
        ctx.moveTo(px, y(c.high));
        ctx.lineTo(px, y(c.low));
      }
      ctx.strokeStyle = color;
      ctx.stroke();
      // Bodies: open-close box, at least 1 px tall so a doji (open = close) stays visible.
      ctx.beginPath();
      for (let i = from; i <= to; i++) {
        const c = f.candles[i];
        if (!c) continue;
        if (c.close >= c.open !== up) continue;
        const top = y(Math.max(c.open, c.close));
        const h = Math.max(1, y(Math.min(c.open, c.close)) - top);
        ctx.rect(Math.round(x(i) - bodyW / 2), Math.round(top), bodyW, Math.round(h) || 1);
      }
      ctx.fillStyle = color;
      ctx.fill();
    }
  } else {
    ctx.beginPath();
    for (let i = from; i <= to; i++) {
      const c = f.candles[i];
      if (!c) continue;
      const px = x(i);
      const py = y(c.close);
      if (i === from) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.strokeStyle = COLORS.line;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.lineWidth = 1;
  }
  ctx.restore();

  // --- last price: dashed line + label on the axis ---
  const last = f.candles[count - 1];
  if (!last) return;
  const lastColor = last.close >= last.open ? COLORS.up : COLORS.down;
  const ly = y(last.close);
  if (ly >= 0 && ly <= plotH) {
    ctx.setLineDash([2, 3]);
    ctx.strokeStyle = lastColor;
    ctx.beginPath();
    ctx.moveTo(0, crisp(ly));
    ctx.lineTo(plotW, crisp(ly));
    ctx.stroke();
    ctx.setLineDash([]);
    axisLabel(ctx, formatPrice(last.close), plotW, ly, lastColor, '#ffffff');
  }

  // --- crosshair ---
  let hovered = last;
  const ch = f.crosshair;
  if (ch && ch.x >= 0 && ch.x < plotW && ch.y >= 0 && ch.y < plotH) {
    const i = Math.min(to, Math.max(from, xToIndex(ch.x, count, plotW, f.view)));
    hovered = f.candles[i] ?? last;
    const cx = crisp(x(i));
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = COLORS.crosshair;
    ctx.beginPath();
    ctx.moveTo(cx, 0);
    ctx.lineTo(cx, plotH);
    ctx.moveTo(0, crisp(ch.y));
    ctx.lineTo(plotW, crisp(ch.y));
    ctx.stroke();
    ctx.setLineDash([]);
    if (ch.y >= pricePane.top && ch.y <= pricePane.top + pricePane.height) {
      const price = yToPrice(ch.y, range, pricePane.top, pricePane.height);
      axisLabel(ctx, formatPrice(price), plotW, ch.y, COLORS.labelBg, COLORS.text);
    }
    const label = formatTime(hovered.time, '1s');
    const w = ctx.measureText(label).width + 12;
    ctx.fillStyle = COLORS.labelBg;
    ctx.fillRect(cx - w / 2, plotH, w, TIME_AXIS_HEIGHT);
    ctx.fillStyle = COLORS.text;
    ctx.textAlign = 'center';
    ctx.fillText(label, cx, plotH + TIME_AXIS_HEIGHT / 2);
  }

  // --- legend (OHLCV of the hovered candle, or the newest) ---
  const color = hovered.close >= hovered.open ? COLORS.up : COLORS.down;
  const change = hovered.close - hovered.open;
  const pct = hovered.open !== 0 ? (change / hovered.open) * 100 : 0;
  const parts: Array<[string, string]> = [
    ['O', formatPrice(hovered.open)],
    ['H', formatPrice(hovered.high)],
    ['L', formatPrice(hovered.low)],
    ['C', formatPrice(hovered.close)],
    ['', `${change >= 0 ? '+' : ''}${formatPrice(change)} (${pct.toFixed(2)}%)`],
    ['V', formatVolume(hovered.volume)],
  ];
  ctx.textAlign = 'left';
  let lx = 8;
  for (const [key, value] of parts) {
    if (key) {
      ctx.fillStyle = COLORS.axisText;
      ctx.fillText(key, lx, 12);
      lx += ctx.measureText(key).width + 3;
    }
    ctx.fillStyle = color;
    ctx.fillText(value, lx, 12);
    lx += ctx.measureText(value).width + 10;
  }
}

/** Half-pixel offset: a 1 px line on x = 10.5 covers one pixel column, on x = 10 it blurs over two. */
function crisp(v: number): number {
  return Math.round(v) + 0.5;
}

function axisLabel(
  ctx: CanvasRenderingContext2D,
  text: string,
  plotW: number,
  y: number,
  bg: string,
  fg: string,
): void {
  ctx.fillStyle = bg;
  ctx.fillRect(plotW, y - 9, PRICE_AXIS_WIDTH, 18);
  ctx.fillStyle = fg;
  ctx.textAlign = 'left';
  ctx.fillText(text, plotW + 6, y);
}

export function formatPrice(p: number): string {
  return p.toFixed(2);
}

function formatVolume(v: number): string {
  return v >= 1000 ? v.toFixed(0) : v.toFixed(4);
}

/** Local time. Minute timeframes drop the seconds, like TradingView's axis. */
export function formatTime(timeMs: number, timeframe: Timeframe): string {
  const d = new Date(timeMs);
  const pad = (n: number) => String(n).padStart(2, '0');
  const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return timeframe === '1m' || timeframe === '5m' ? hm : `${hm}:${pad(d.getSeconds())}`;
}
