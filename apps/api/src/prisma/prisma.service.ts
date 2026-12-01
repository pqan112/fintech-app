import type { OnModuleDestroy } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client.js';

/**
 * Lesson 06: the one database client of the app.
 *
 * Prisma 7 talks to Postgres through a "driver adapter": here the plain `pg` driver.
 * The adapter owns the connection pool (a few TCP connections kept open and reused,
 * because opening one per query costs a TCP + TLS + auth round trip).
 *
 * Not @Injectable: it takes the connection string as an argument, so PrismaModule builds it
 * with useFactory (same reason as MockMarketDataProvider). Tests pass TEST_DATABASE_URL.
 */
export class PrismaService extends PrismaClient implements OnModuleDestroy {
  constructor(connectionString: string) {
    super({ adapter: new PrismaPg({ connectionString }) });
  }

  /** Close the pool on shutdown, or Node keeps the process alive on open sockets. */
  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }
}
