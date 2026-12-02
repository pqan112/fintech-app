import { z } from 'zod';

/**
 * Lesson 14: GET /api/metrics — what the realtime server is doing right now.
 *
 * Plain JSON for the debug panel. A real deployment would expose the same counters in the
 * Prometheus text format (or push them with OpenTelemetry) and graph them in Grafana.
 * Rates are "during the last full second"; totals count since the process started.
 */
const count = z.number().int().nonnegative();
const ms = z.number().nonnegative();

export const ServerMetricsResponseSchema = z.object({
  uptimeSeconds: z.number().nonnegative(),
  connections: count,
  perSecond: z.object({
    framesIn: count,
    framesOut: count,
    bytesOut: count,
  }),
  totals: z.object({
    framesIn: count,
    framesOut: count,
    bytesOut: count,
    /** Client frames refused by the parser, by error code. */
    rejected: z.record(z.string(), count),
    /** Commands refused by the per-connection token bucket. */
    rateLimited: count,
    /** Sockets closed with 1008 for flooding. */
    rateLimitCloses: count,
    /** Upgrade requests refused by the Origin allowlist (never became a socket). */
    originRejected: count,
    /** Stream frames NOT sent to a slow client (it will see a seq gap and resync). */
    slowDropped: count,
    /** Clients terminated because too much was queued for them. */
    slowTerminated: count,
  }),
  /** How late timers/callbacks ran during the last second: a busy event loop delays every tick. */
  eventLoopLagMs: z.object({ p50: ms, p99: ms, max: ms }),
  memory: z.object({ rssMb: ms, heapUsedMb: ms }),
});

export type ServerMetricsResponse = z.infer<typeof ServerMetricsResponseSchema>;

/** Lesson 14: GET /api/health/ready. 503 with the same shape when a check fails. */
export const ReadinessResponseSchema = z.object({
  status: z.enum(['ready', 'not_ready']),
  checks: z.object({ database: z.enum(['ok', 'down']) }),
});
export type ReadinessResponse = z.infer<typeof ReadinessResponseSchema>;
