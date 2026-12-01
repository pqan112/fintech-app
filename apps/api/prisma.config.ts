import 'dotenv/config';
import { defineConfig } from 'prisma/config';

/**
 * Lesson 06: Prisma CLI config (prisma generate / migrate). Prisma 7 reads the connection
 * string here, not from schema.prisma. The running app gets its own via PrismaService.
 *
 * `?? ''`: `prisma generate` needs no database, so it must work without a .env (CI, fresh clone).
 */
export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  datasource: { url: process.env.DATABASE_URL ?? '' },
});
