import { Controller, Get } from '@nestjs/common';
import type { ServerMetricsResponse } from '@fintech/shared';
import { ConnectionRegistry } from '../realtime/connection-registry.js';
import { ServerMetrics } from './server-metrics.js';

/**
 * Lesson 14: GET /api/metrics. Read-only, cheap, and in production NOT public: it tells an
 * attacker how many users are online and how loaded the server is. Put it on an internal port
 * or behind auth (see doc 11).
 */
@Controller('metrics')
export class MetricsController {
  constructor(
    private readonly metrics: ServerMetrics,
    private readonly registry: ConnectionRegistry,
  ) {}

  @Get()
  get(): ServerMetricsResponse {
    return this.metrics.snapshot(this.registry.size);
  }
}
