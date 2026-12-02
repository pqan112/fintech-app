import { useEffect } from 'react';
import type { FaultStats } from '../realtime/fault-injector';
import type { OrderSyncStats } from '../realtime/order-sync';
import type { SyncStats } from '../realtime/stream-sync';
import type { TransactionSyncStats } from '../realtime/transaction-sync';
import { createExternalStore, useExternalStore } from './external-store';

/** Lesson 10: render time of one <Profiler> region, measured by React (dev only). */
export interface RenderTimeStat {
  /** ms spent rendering this region during the last full second. */
  msPerSec: number;
  /** Commits of the region during the last full second. */
  commitsPerSec: number;
  /** Slowest single commit during the last full second. */
  maxMs: number;
}

/** Lesson 11: the chart's rAF loop, during the last full second. */
export interface ChartDrawStat {
  /** Frames where the canvas was redrawn. */
  draws: number;
  /** Frames skipped because nothing changed (dirty flag clean). */
  skipped: number;
  /** Average and slowest draw, ms. */
  avgMs: number;
  maxMs: number;
}

/** Commits of one component: total since start, and in the last full second. */
export interface RenderStat {
  total: number;
  perSec: number;
}

/**
 * Lesson 09: the four frequencies, per second, left to right along the pipeline.
 *   network → processed → (coalesced away) → stateUpdates → renders → fps
 */
export interface PipelineRates {
  /** Frames the socket delivered. */
  network: number;
  /** Frames that passed the seq checks and reached the app (all streams). */
  processed: number;
  /** Quotes/books replaced in a batch before anyone saw them. */
  coalesced: number;
  /** Queued trades dropped beyond the per-symbol limit. */
  trimmed: number;
  /** Writes to the market store (one per flush, plus REST snapshots). */
  stateUpdates: number;
  /** Component commits, all counted components together. */
  renders: number;
  /** Animation frames the browser ran (0 when the tab is hidden). */
  fps: number;
}

export interface PipelineTotals {
  processed: number;
  coalesced: number;
  trimmed: number;
  stateUpdates: number;
}

export interface MetricsSnapshot {
  /** Frames the socket delivered (network frequency, before faults and seq checks). */
  received: number;
  /** Frames rejected by the protocol parser. */
  invalid: number;
  msgPerSec: number;
  /** Lesson 05/06 counters, copied from StreamSync / OrderSync / FaultInjector. */
  sync: SyncStats | null;
  orders: OrderSyncStats | null;
  /** Lesson 12. */
  transactions: TransactionSyncStats | null;
  faults: FaultStats;
  /** Render frequency, per component name. */
  renders: Record<string, RenderStat>;
  /** Lesson 10: per Profiler region. */
  renderTime: Record<string, RenderTimeStat>;
  /** Lesson 11. */
  chart: ChartDrawStat;
  /** Lesson 09. */
  perSec: PipelineRates;
  totals: PipelineTotals;
}

const ZERO_RATES: PipelineRates = {
  network: 0,
  processed: 0,
  coalesced: 0,
  trimmed: 0,
  stateUpdates: 0,
  renders: 0,
  fps: 0,
};
const ZERO_TOTALS: PipelineTotals = { processed: 0, coalesced: 0, trimmed: 0, stateUpdates: 0 };
const ZERO_CHART: ChartDrawStat = { draws: 0, skipped: 0, avgMs: 0, maxMs: 0 };

export const INITIAL_METRICS: MetricsSnapshot = {
  received: 0,
  invalid: 0,
  msgPerSec: 0,
  sync: null,
  orders: null,
  transactions: null,
  faults: { dropped: 0, delayed: 0 },
  renders: {},
  renderTime: {},
  chart: ZERO_CHART,
  perSec: ZERO_RATES,
  totals: ZERO_TOTALS,
};

/** A running total plus "how many in the last full second". */
interface RateCounter {
  total: number;
  atLastSecond: number;
  perSec: number;
}
const newCounter = (): RateCounter => ({ total: 0, atLastSecond: 0, perSec: 0 });
function roll(counter: RateCounter): void {
  counter.perSec = counter.total - counter.atLastSecond;
  counter.atLastSecond = counter.total;
}

export interface PublishedStats {
  sync: SyncStats;
  orders: OrderSyncStats;
  transactions: TransactionSyncStats;
  faults: FaultStats;
}

/**
 * Lesson 07: debug metrics in the hand-written store (external-store.ts).
 *
 * Two layers, on purpose:
 *  - counters: plain mutable numbers. countFrame() runs up to 1000 times per second and
 *    costs one addition. Nobody is notified.
 *  - snapshot: an immutable object React reads. publish() builds a new one on a clock
 *    (every 250 ms from runtime.ts), so the panel re-renders at most 4 times per second
 *    whatever the message rate.
 *
 * Mutating the snapshot in place instead would break useSyncExternalStore: the reference
 * stays the same, so React decides nothing changed and shows stale numbers.
 */
export function createMetrics() {
  const store = createExternalStore<MetricsSnapshot>(INITIAL_METRICS);
  let invalid = 0;
  let network = newCounter();
  let processed = newCounter();
  let coalesced = newCounter();
  let trimmed = newCounter();
  let stateUpdates = newCounter();
  let frames = newCounter();
  let rendersPerSec = 0;
  const renders = new Map<string, RateCounter>();
  /** Lesson 10: accumulates during the current second, published at rollSecond. */
  const timing = new Map<string, { ms: number; commits: number; maxMs: number }>();
  let renderTime: Record<string, RenderTimeStat> = {};
  /** Lesson 11: accumulates during the current second, published at rollSecond. */
  const chartAcc = { draws: 0, skipped: 0, ms: 0, maxMs: 0 };
  let chart: ChartDrawStat = ZERO_CHART;

  return {
    store,
    /** Network frequency: one per socket frame. */
    countFrame(): void {
      network.total += 1;
    },
    countProcessed(): void {
      processed.total += 1;
    },
    countCoalesced(): void {
      coalesced.total += 1;
    },
    countTrimmed(): void {
      trimmed.total += 1;
    },
    countStateUpdate(): void {
      stateUpdates.total += 1;
    },
    /** One per requestAnimationFrame callback (fps-meter.ts). */
    countAnimationFrame(): void {
      frames.total += 1;
    },
    countInvalid(): void {
      invalid += 1;
    },
    countRender(name: string): void {
      const stat = renders.get(name);
      if (stat) stat.total += 1;
      else renders.set(name, { ...newCounter(), total: 1 });
    },
    /** Lesson 10: one Profiler commit (actualDuration in ms). */
    countRenderTime(region: string, ms: number): void {
      const t = timing.get(region);
      if (t) {
        t.ms += ms;
        t.commits += 1;
        t.maxMs = Math.max(t.maxMs, ms);
      } else timing.set(region, { ms, commits: 1, maxMs: ms });
    },
    /** Lesson 11: one chart frame that was drawn, and how long the draw took. */
    countChartDraw(ms: number): void {
      chartAcc.draws += 1;
      chartAcc.ms += ms;
      chartAcc.maxMs = Math.max(chartAcc.maxMs, ms);
    },
    /** Lesson 11: one chart frame skipped (nothing changed). */
    countChartSkip(): void {
      chartAcc.skipped += 1;
    },
    /** Called once per second: turns "frames so far" into rates. */
    rollSecond(): void {
      for (const counter of [network, processed, coalesced, trimmed, stateUpdates, frames]) {
        roll(counter);
      }
      renderTime = {};
      for (const [region, t] of timing) {
        renderTime[region] = { msPerSec: t.ms, commitsPerSec: t.commits, maxMs: t.maxMs };
        t.ms = 0;
        t.commits = 0;
        t.maxMs = 0;
      }
      chart = {
        draws: chartAcc.draws,
        skipped: chartAcc.skipped,
        avgMs: chartAcc.draws ? chartAcc.ms / chartAcc.draws : 0,
        maxMs: chartAcc.maxMs,
      };
      chartAcc.draws = chartAcc.skipped = chartAcc.ms = chartAcc.maxMs = 0;
      rendersPerSec = 0;
      for (const stat of renders.values()) {
        roll(stat);
        rendersPerSec += stat.perSec;
      }
    },
    /** Copies the counters into a NEW snapshot and notifies subscribers once. */
    publish(stats: PublishedStats | null): void {
      const renderStats: Record<string, RenderStat> = {};
      for (const [name, stat] of renders) {
        renderStats[name] = { total: stat.total, perSec: stat.perSec };
      }
      const prev = store.getSnapshot();
      store.setState({
        received: network.total,
        invalid,
        msgPerSec: network.perSec,
        perSec: {
          network: network.perSec,
          processed: processed.perSec,
          coalesced: coalesced.perSec,
          trimmed: trimmed.perSec,
          stateUpdates: stateUpdates.perSec,
          renders: rendersPerSec,
          fps: frames.perSec,
        },
        totals: {
          processed: processed.total,
          coalesced: coalesced.total,
          trimmed: trimmed.total,
          stateUpdates: stateUpdates.total,
        },
        sync: stats ? stats.sync : prev.sync,
        orders: stats ? stats.orders : prev.orders,
        transactions: stats ? stats.transactions : prev.transactions,
        faults: stats ? stats.faults : prev.faults,
        renders: renderStats,
        renderTime,
        chart,
      });
    },
    reset(): void {
      invalid = 0;
      network = newCounter();
      processed = newCounter();
      coalesced = newCounter();
      trimmed = newCounter();
      stateUpdates = newCounter();
      frames = newCounter();
      rendersPerSec = 0;
      renders.clear();
      timing.clear();
      renderTime = {};
      chartAcc.draws = chartAcc.skipped = chartAcc.ms = chartAcc.maxMs = 0;
      chart = ZERO_CHART;
      store.setState(INITIAL_METRICS);
    },
  };
}

export type Metrics = ReturnType<typeof createMetrics>;

/** The app's single metrics instance. Tests create their own with createMetrics(). */
export const metrics = createMetrics();

export function useMetrics<S>(selector: (snapshot: MetricsSnapshot) => S): S {
  return useExternalStore(metrics.store, selector);
}

/**
 * Counts commits of the calling component (shown in the "Renders" table).
 *
 * useEffect without a dependency array runs after EVERY commit, so this counts renders React
 * actually committed. Counting in the render body would also count renders React throws
 * away, and StrictMode calls the render body twice in dev.
 * countRender() does not notify anyone: notifying here would re-render the table, which
 * would count a render, which would notify... an infinite loop.
 */
export function useRenderCount(name: string): void {
  useEffect(() => {
    metrics.countRender(name);
  });
}
