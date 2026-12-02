import { useEffect } from 'react';
import type { FaultStats } from '../realtime/fault-injector';
import type { OrderSyncStats } from '../realtime/order-sync';
import type { SyncStats } from '../realtime/stream-sync';
import { createExternalStore, useExternalStore } from './external-store';

/** Commits of one component: total since start, and in the last full second. */
export interface RenderStat {
  total: number;
  perSec: number;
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
  faults: FaultStats;
  /** Render frequency, per component name. */
  renders: Record<string, RenderStat>;
}

export const INITIAL_METRICS: MetricsSnapshot = {
  received: 0,
  invalid: 0,
  msgPerSec: 0,
  sync: null,
  orders: null,
  faults: { dropped: 0, delayed: 0 },
  renders: {},
};

export interface PublishedStats {
  sync: SyncStats;
  orders: OrderSyncStats;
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
  let received = 0;
  let invalid = 0;
  let framesThisSecond = 0;
  let msgPerSec = 0;
  const renders = new Map<string, { total: number; atLastSecond: number; perSec: number }>();

  return {
    store,
    countFrame(): void {
      received += 1;
      framesThisSecond += 1;
    },
    countInvalid(): void {
      invalid += 1;
    },
    countRender(name: string): void {
      const stat = renders.get(name);
      if (stat) stat.total += 1;
      else renders.set(name, { total: 1, atLastSecond: 0, perSec: 0 });
    },
    /** Called once per second: turns "frames so far" into rates. */
    rollSecond(): void {
      msgPerSec = framesThisSecond;
      framesThisSecond = 0;
      for (const stat of renders.values()) {
        stat.perSec = stat.total - stat.atLastSecond;
        stat.atLastSecond = stat.total;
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
        received,
        invalid,
        msgPerSec,
        sync: stats ? stats.sync : prev.sync,
        orders: stats ? stats.orders : prev.orders,
        faults: stats ? stats.faults : prev.faults,
        renders: renderStats,
      });
    },
    reset(): void {
      received = 0;
      invalid = 0;
      framesThisSecond = 0;
      msgPerSec = 0;
      renders.clear();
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
