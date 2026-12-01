/**
 * Lesson 04: how long to wait before reconnect attempt N.
 *
 *   ceiling(N) = min(maxMs, baseMs × 2^N)        exponential, capped
 *   delay(N)   = random(0, ceiling(N))            "full jitter"
 *
 * Exponential: a server that is down gets fewer and fewer attempts per client.
 * Cap: after a long outage the user still reconnects within maxMs once it is back.
 * Jitter: when the server restarts, 10 000 clients that all lost the socket at the same
 * moment do not all retry at the same moment (thundering herd). They spread over the window.
 */
export interface BackoffOptions {
  baseMs: number;
  maxMs: number;
}

export const DEFAULT_BACKOFF: BackoffOptions = { baseMs: 500, maxMs: 30_000 };

/** attempt is 0-based: the first retry after a drop is attempt 0. */
export function backoffCeiling(attempt: number, options: BackoffOptions = DEFAULT_BACKOFF): number {
  // 2 ** 1100 is Infinity, and Math.min(max, Infinity) is still max, so no overflow problem.
  return Math.min(options.maxMs, options.baseMs * 2 ** attempt);
}

/** random is injectable so tests are deterministic. It must return a value in [0, 1). */
export function backoffDelay(
  attempt: number,
  options: BackoffOptions = DEFAULT_BACKOFF,
  random: () => number = Math.random,
): number {
  return Math.floor(random() * backoffCeiling(attempt, options));
}
