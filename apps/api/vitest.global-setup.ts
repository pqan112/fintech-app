import { execSync } from 'node:child_process';

/**
 * Lesson 06: before any test, apply every migration to the TEST database (fintech_test).
 * `migrate deploy` only applies existing migration files; it never creates new ones.
 *
 * No TEST_DATABASE_URL (no .env): database specs skip themselves, the rest still runs.
 * TEST_DATABASE_URL set but Postgres down: fail loudly, a silent skip would hide it.
 */
export default function setup(): void {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) {
    console.warn('[db] TEST_DATABASE_URL is not set: database tests will be skipped');
    return;
  }
  try {
    execSync('pnpm exec prisma migrate deploy', {
      stdio: 'pipe',
      env: { ...process.env, DATABASE_URL: url },
    });
  } catch (err) {
    const output = (err as { stdout?: Buffer }).stdout?.toString() ?? String(err);
    throw new Error(
      `[db] cannot migrate the test database. Is it running? (docker compose up -d)\n${output}`,
      { cause: err },
    );
  }
}
