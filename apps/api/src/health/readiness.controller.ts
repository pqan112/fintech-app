import { Controller, Get, HttpException, HttpStatus } from '@nestjs/common';
import type { ReadinessResponse } from '@fintech/shared';
import { PrismaService } from '../prisma/prisma.service.js';

/** A check that hangs is a failed check: a load balancer will not wait 30 s for an answer. */
export const READY_TIMEOUT_MS = 1000;

/**
 * Lesson 14: liveness vs readiness.
 *
 *   GET /api/health        liveness:  "the process answers". Restart it if this fails.
 *   GET /api/health/ready  readiness: "it can do its job" (the database answers).
 *                          Stop sending traffic if this fails, but do NOT restart it:
 *                          restarting the api does not fix a database that is down.
 *
 * Kubernetes / load balancers call both every few seconds. Readiness must be cheap
 * (SELECT 1) and bounded in time.
 */
@Controller('health')
export class ReadinessController {
  constructor(private readonly prisma: PrismaService) {}

  @Get('ready')
  async ready(): Promise<ReadinessResponse> {
    const database = await this.checkDatabase();
    const body: ReadinessResponse = {
      status: database === 'ok' ? 'ready' : 'not_ready',
      checks: { database },
    };
    if (database !== 'ok') throw new HttpException(body, HttpStatus.SERVICE_UNAVAILABLE);
    return body;
  }

  private async checkDatabase(): Promise<'ok' | 'down'> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<'down'>((resolve) => {
      timer = setTimeout(() => resolve('down'), READY_TIMEOUT_MS);
    });
    const query = this.prisma.$queryRaw`SELECT 1`.then(
      () => 'ok' as const,
      () => 'down' as const,
    );
    try {
      return await Promise.race([query, timeout]);
    } finally {
      clearTimeout(timer);
    }
  }
}
