import { ServerMetricsResponseSchema, type ServerMetricsResponse } from '@fintech/shared';
import { getJson } from './http';

/** Lesson 14: GET /api/metrics — the server's own counters (not the browser's). */
export function fetchServerMetrics(signal?: AbortSignal): Promise<ServerMetricsResponse> {
  return getJson('/api/metrics', ServerMetricsResponseSchema, signal);
}
