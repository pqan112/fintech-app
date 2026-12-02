import { existsSync } from 'node:fs';
import { PrismaService } from './prisma/prisma.service.js';
import { seedTransactions } from './transactions/seed-transactions.js';

/**
 * Lesson 12: `pnpm db:seed` — fills the DEV database with past transactions to scroll.
 * Run by hand, never on api start. Refuses when transactions exist (pass --force to add more).
 */
async function main(): Promise<void> {
  if (existsSync('.env')) process.loadEnvFile('.env');
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set (apps/api/.env)');
  const prisma = new PrismaService(url);
  try {
    const existing = await prisma.transaction.count();
    if (existing > 0 && !process.argv.includes('--force')) {
      console.log(
        `[seed] ${existing} transactions already exist, nothing done (--force adds more)`,
      );
      return;
    }
    const result = await seedTransactions(prisma);
    console.log(
      `[seed] created ${result.orders} filled orders, ${result.transactions} transactions`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

void main();
