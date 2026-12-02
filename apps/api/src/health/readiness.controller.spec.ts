import { HttpException } from '@nestjs/common';
import { afterEach, describe, expect, it } from 'vitest';
import { PrismaService } from '../prisma/prisma.service.js';
import { ReadinessController } from './readiness.controller.js';

const url = process.env.TEST_DATABASE_URL;

describe('ReadinessController (Lesson 14)', () => {
  const clients: PrismaService[] = [];
  afterEach(async () => {
    for (const c of clients.splice(0)) await c.$disconnect();
  });

  it.skipIf(!url)('ready when the database answers', async () => {
    const prisma = new PrismaService(url!);
    clients.push(prisma);
    expect(await new ReadinessController(prisma).ready()).toEqual({
      status: 'ready',
      checks: { database: 'ok' },
    });
  });

  it('503 not_ready when the database is unreachable (and answers within the timeout)', async () => {
    const prisma = new PrismaService('postgresql://nobody:nothing@127.0.0.1:1/none');
    clients.push(prisma);
    const started = Date.now();
    const error = await new ReadinessController(prisma).ready().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(HttpException);
    expect((error as HttpException).getStatus()).toBe(503);
    expect((error as HttpException).getResponse()).toEqual({
      status: 'not_ready',
      checks: { database: 'down' },
    });
    expect(Date.now() - started).toBeLessThan(2000);
  });
});
