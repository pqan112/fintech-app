/**
 * Prices and quantities live as INTEGER counts of their smallest unit ("ticks"):
 * BTCUSDT 90000.01 with 2 decimals is 9000001 ticks. Integer + and - are exact, so the
 * random walk never accumulates float error. Only formatTicks turns them into the
 * decimal strings the protocol carries.
 *
 * Number is exact for integers up to 2^53 (~9e15): far above any tick count used here.
 */

/** 9000001 ticks, 2 decimals -> "90000.01". 5 ticks, 2 decimals -> "0.05". */
export function formatTicks(ticks: number, decimals: number): string {
  if (!Number.isSafeInteger(ticks) || ticks < 0) {
    throw new RangeError(`ticks must be a non-negative safe integer, got ${ticks}`);
  }
  if (decimals === 0) return String(ticks);
  const digits = String(ticks).padStart(decimals + 1, '0');
  return `${digits.slice(0, -decimals)}.${digits.slice(-decimals)}`;
}

/** Uniform random integer in [min, max] (both inclusive). */
export function randomInt(random: () => number, min: number, max: number): number {
  return min + Math.floor(random() * (max - min + 1));
}
