import { Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import type { ServerMetricsResponse } from '@fintech/shared';
import type { ConnectionObserver } from '../realtime/client-connection.js';

/** A running total plus "how many in the last full second" (same idea as the web metrics). */
class Rate {
  total = 0;
  perSecond = 0;
  private atLastSecond = 0;
  add(n = 1): void {
    this.total += n;
  }
  roll(): void {
    this.perSecond = this.total - this.atLastSecond;
    this.atLastSecond = this.total;
  }
}

const NS_PER_MS = 1e6;
const MB = 1024 * 1024;

/**
 * Lesson 14: server-side observability, without a library.
 *
 * Counting is a plain addition on the hot path (a frame sent at 1000 msg/s × N clients must
 * stay cheap). Rates are computed once per second. The snapshot is built only when someone
 * asks (GET /api/metrics), so nobody pays for metrics nobody reads.
 *
 * Event loop lag: Node runs all JS on one thread. If one callback takes 200 ms, every timer,
 * every WebSocket frame, every HTTP request waits 200 ms. monitorEventLoopDelay measures
 * exactly that delay. It is the first number to look at when "prices are late".
 */
@Injectable()
export class ServerMetrics implements ConnectionObserver, OnModuleInit, OnModuleDestroy {
  private readonly startedAt = Date.now();
  private readonly framesIn = new Rate();
  private readonly framesOut = new Rate();
  private readonly bytesOut = new Rate();
  private readonly rejected = new Map<string, number>();
  private rateLimited = 0;
  private rateLimitCloses = 0;
  private originRejected = 0;
  private slowDropped = 0;
  private slowTerminated = 0;
  private lag = { p50: 0, p99: 0, max: 0 };
  private histogram: ReturnType<typeof monitorEventLoopDelay> | undefined;
  private timer: NodeJS.Timeout | undefined;

  onModuleInit(): void {
    this.histogram = monitorEventLoopDelay({ resolution: 10 });
    this.histogram.enable();
    this.timer = setInterval(() => this.rollSecond(), 1000);
  }

  onModuleDestroy(): void {
    clearInterval(this.timer);
    this.histogram?.disable();
  }

  // ---- ConnectionObserver (called by ClientConnection) ----
  sent(bytes: number): void {
    this.framesOut.add();
    this.bytesOut.add(bytes);
  }
  dropped(): void {
    this.slowDropped += 1;
  }
  terminatedSlow(): void {
    this.slowTerminated += 1;
  }

  // ---- called by the gateway / adapter ----
  frameIn(): void {
    this.framesIn.add();
  }
  rejectedFrame(code: string): void {
    this.rejected.set(code, (this.rejected.get(code) ?? 0) + 1);
  }
  rateLimitedCommand(): void {
    this.rateLimited += 1;
  }
  rateLimitClose(): void {
    this.rateLimitCloses += 1;
  }
  originRejection(): void {
    this.originRejected += 1;
  }

  /** Public for tests. */
  rollSecond(): void {
    for (const rate of [this.framesIn, this.framesOut, this.bytesOut]) rate.roll();
    if (this.histogram) {
      this.lag = {
        p50: this.histogram.percentile(50) / NS_PER_MS,
        p99: this.histogram.percentile(99) / NS_PER_MS,
        max: this.histogram.max / NS_PER_MS,
      };
      this.histogram.reset();
    }
  }

  snapshot(connections: number): ServerMetricsResponse {
    const memory = process.memoryUsage();
    return {
      uptimeSeconds: Math.round((Date.now() - this.startedAt) / 1000),
      connections,
      perSecond: {
        framesIn: this.framesIn.perSecond,
        framesOut: this.framesOut.perSecond,
        bytesOut: this.bytesOut.perSecond,
      },
      totals: {
        framesIn: this.framesIn.total,
        framesOut: this.framesOut.total,
        bytesOut: this.bytesOut.total,
        rejected: Object.fromEntries(this.rejected),
        rateLimited: this.rateLimited,
        rateLimitCloses: this.rateLimitCloses,
        originRejected: this.originRejected,
        slowDropped: this.slowDropped,
        slowTerminated: this.slowTerminated,
      },
      eventLoopLagMs: {
        p50: round(this.lag.p50),
        p99: round(this.lag.p99),
        max: round(this.lag.max),
      },
      memory: { rssMb: round(memory.rss / MB), heapUsedMb: round(memory.heapUsed / MB) },
    };
  }
}

const round = (n: number) => (Number.isFinite(n) ? Math.round(n * 10) / 10 : 0);
