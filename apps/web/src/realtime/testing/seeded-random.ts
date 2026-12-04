/**
 * Lesson 15: a random number generator with a seed (mulberry32). Same seed → same sequence,
 * on every run and every machine. A test that uses Math.random() and fails once cannot be
 * replayed; a test that uses seededRandom(42) fails the same way every time.
 *
 * Test-only. The api has its own copy (apps/api/src/market/random.ts) for the market engine.
 */
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
