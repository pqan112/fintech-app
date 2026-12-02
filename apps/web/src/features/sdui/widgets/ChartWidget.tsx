import { useEffect, useRef, useState } from 'react';
import { SYMBOLS, type MarketSymbol, type WidgetPropsOf } from '@fintech/shared';
import { candleSeries } from '../../../chart/candle-series';
import { DEFAULT_VIEW, panView, zoomView, type ChartView } from '../../../chart/chart-scale';
import { drawChart, PRICE_AXIS_WIDTH, type ChartType } from '../../../chart/draw-chart';
import { startRenderLoop } from '../../../chart/render-loop';
import { DEFAULT_TIMEFRAME, TIMEFRAMES, type Timeframe } from '../../../chart/timeframes';
import { browserFrameApi } from '../../../realtime/flush-scheduler';
import { HEAVY_DRAW_MS, useChartStore } from '../../../store/chart-store';
import { metrics, useRenderCount } from '../../../store/metrics-store';

/**
 * What the rAF loop reads. A plain mutable object in a ref, on purpose:
 * the mouse moves up to 120 times per second, and a setState per move would re-render the
 * widget per move. Writing here costs nothing; the loop picks it up on the next frame.
 */
interface LiveChartState {
  symbol: MarketSymbol;
  timeframe: Timeframe;
  type: ChartType;
  view: ChartView;
  crosshair: { x: number; y: number } | null;
  size: { width: number; height: number; dpr: number };
  /** Bumped by every UI change (hover, zoom, resize, filter). Part of the dirty check. */
  uiVersion: number;
}

/**
 * Lesson 11: TradingView-style canvas chart.
 *
 * React renders this component when a FILTER changes (symbol, timeframe, type, follow/scrolled).
 * That is a handful of renders per minute. Trades, hover, zoom and drag never re-render it:
 * they mutate CandleSeries or the ref, and the rAF loop draws. Watch "ChartWidget" in the
 * Renders table stay flat at 1000 msg/s.
 */
export function ChartWidget({ symbol: initialSymbol }: WidgetPropsOf<'chart'>) {
  useRenderCount('ChartWidget');
  const [symbol, setSymbol] = useState(initialSymbol);
  const [timeframe, setTimeframe] = useState<Timeframe>(DEFAULT_TIMEFRAME);
  const [type, setType] = useState<ChartType>('candles');
  // Only a CHANGE of "following live data" is React state (shows the "Go live" button).
  const [following, setFollowing] = useState(true);
  const followingRef = useRef(true);
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const live = useRef<LiveChartState>({
    symbol: initialSymbol,
    timeframe: DEFAULT_TIMEFRAME,
    type: 'candles',
    view: DEFAULT_VIEW,
    crosshair: null,
    size: { width: 0, height: 0, dpr: 1 },
    uiVersion: 0,
  });

  /**
   * Filters: React state for the toolbar, plus the same value written into the ref for the
   * loop. Done in the click handler, not in an effect, so the next frame already uses it.
   * A new symbol or timeframe also resets zoom/scroll (old offsets mean nothing there).
   */
  const changeFilter = (patch: Partial<Pick<LiveChartState, 'symbol' | 'timeframe' | 'type'>>) => {
    const s = live.current;
    Object.assign(s, patch);
    if (patch.symbol || patch.timeframe) s.view = DEFAULT_VIEW;
    s.uiVersion += 1;
    if (patch.symbol) setSymbol(patch.symbol);
    if (patch.timeframe) setTimeframe(patch.timeframe);
    if (patch.type) setType(patch.type);
    if (s.view.rightOffset === 0) {
      followingRef.current = true;
      setFollowing(true);
    }
  };

  // Mount once: canvas sizing, input listeners, the rAF loop. Everything is undone on unmount.
  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!container || !canvas || !ctx) return;
    const s = live.current;

    const count = () => candleSeries.candles(s.symbol, s.timeframe).length;
    const plotWidth = () => Math.max(0, s.size.width - PRICE_AXIS_WIDTH);
    const setView = (view: ChartView) => {
      s.view = view;
      s.uiVersion += 1;
      // setState only when the boolean flips: React bails out when the value is the same,
      // but we skip even the call during a drag (dozens per second).
      const isFollowing = view.rightOffset === 0;
      if (isFollowing !== followingRef.current) {
        followingRef.current = isFollowing;
        setFollowing(isFollowing);
      }
    };

    // Canvas has TWO sizes: CSS size (layout) and backing store (pixels). On a dpr = 2 screen a
    // 600 px wide canvas needs 1200 real pixels, or every line is blurry.
    const resize = () => {
      const rect = container.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      s.size = { width: rect.width, height: rect.height, dpr };
      canvas.width = Math.round(rect.width * dpr);
      canvas.height = Math.round(rect.height * dpr);
      s.uiVersion += 1;
    };
    const observer = new ResizeObserver(resize);
    observer.observe(container);
    resize();

    let drag: { x: number } | null = null;
    const local = (e: MouseEvent) => {
      const r = canvas.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    const onMove = (e: MouseEvent) => {
      const p = local(e);
      if (drag) {
        setView(panView(s.view, p.x - drag.x, count()));
        drag = { x: p.x };
      }
      s.crosshair = p;
      s.uiVersion += 1;
    };
    const onLeave = () => {
      s.crosshair = null;
      drag = null;
      s.uiVersion += 1;
    };
    const onDown = (e: MouseEvent) => {
      drag = { x: local(e).x };
    };
    const onUp = () => {
      drag = null;
    };
    // Wheel = zoom around the cursor. Must be non-passive to stop the page from scrolling.
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.1 : 1 / 1.1;
      setView(zoomView(s.view, factor, local(e).x, count(), plotWidth()));
    };
    const onDoubleClick = () => setView(DEFAULT_VIEW);

    canvas.addEventListener('mousemove', onMove);
    canvas.addEventListener('mouseleave', onLeave);
    canvas.addEventListener('mousedown', onDown);
    window.addEventListener('mouseup', onUp);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    canvas.addEventListener('dblclick', onDoubleClick);

    // What the last draw showed. Dirty = any of these moved since.
    let drawn = { symbol: s.symbol, data: -1, ui: -1 };
    const stop = startRenderLoop({
      frames: browserFrameApi(),
      isDirty: () =>
        drawn.symbol !== s.symbol ||
        drawn.data !== candleSeries.version(s.symbol) ||
        drawn.ui !== s.uiVersion,
      skipCleanFrames: () => useChartStore.getState().skipCleanFrames,
      draw: () => {
        drawn = { symbol: s.symbol, data: candleSeries.version(s.symbol), ui: s.uiVersion };
        drawChart(ctx, {
          ...s.size,
          candles: candleSeries.candles(s.symbol, s.timeframe),
          view: s.view,
          type: s.type,
          timeframe: s.timeframe,
          crosshair: s.crosshair,
        });
        if (useChartStore.getState().heavyDraw) busyWait(HEAVY_DRAW_MS);
      },
      onDraw: metrics.countChartDraw,
      onSkip: metrics.countChartSkip,
    });

    return () => {
      stop();
      observer.disconnect();
      canvas.removeEventListener('mousemove', onMove);
      canvas.removeEventListener('mouseleave', onLeave);
      canvas.removeEventListener('mousedown', onDown);
      window.removeEventListener('mouseup', onUp);
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('dblclick', onDoubleClick);
    };
  }, []);

  const goLive = () => {
    live.current.view = { ...live.current.view, rightOffset: 0 };
    live.current.uiVersion += 1;
    followingRef.current = true;
    setFollowing(true);
  };

  return (
    <div className="widget chart">
      <div className="row chart-toolbar">
        <select
          value={symbol}
          onChange={(e) => changeFilter({ symbol: e.target.value as MarketSymbol })}
        >
          {SYMBOLS.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
        <span className="chart-sep" />
        {TIMEFRAMES.map((tf) => (
          <button
            key={tf}
            className={tf === timeframe ? 'active' : ''}
            onClick={() => changeFilter({ timeframe: tf })}
          >
            {tf}
          </button>
        ))}
        <span className="chart-sep" />
        <button
          className={type === 'candles' ? 'active' : ''}
          onClick={() => changeFilter({ type: 'candles' })}
        >
          Candles
        </button>
        <button
          className={type === 'line' ? 'active' : ''}
          onClick={() => changeFilter({ type: 'line' })}
        >
          Line
        </button>
        <span className="chart-sep" />
        {following ? (
          <span className="live-dot">LIVE</span>
        ) : (
          <button onClick={goLive}>Go live ⇥</button>
        )}
        <span className="muted chart-hint">wheel: zoom · drag: pan · double-click: reset</span>
      </div>
      <div ref={containerRef} className="chart-canvas">
        <canvas ref={canvasRef} />
      </div>
    </div>
  );
}

/** Simulated slow drawing: blocks the main thread, exactly what a real heavy draw would do. */
function busyWait(ms: number): void {
  const end = performance.now() + ms;
  while (performance.now() < end) {
    // spin
  }
}
