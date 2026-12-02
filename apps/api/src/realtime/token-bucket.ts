/**
 * Lesson 14: a token bucket, the classic rate limiter.
 *
 *   capacity 40 tokens, refill 20 tokens/s, one command = one token
 *
 *   - a burst of 40 commands at once is fine (the app sends SUBSCRIBE + SET_RATE + PING
 *     together on reconnect);
 *   - after that, at most 20 commands/s on average;
 *   - empty bucket → the command is refused, nothing is queued.
 *
 * Analogy: a ticket roll that refills by itself at a fixed speed. You may grab a handful at
 * once, but never more than the roll holds, and never faster than it refills.
 *
 * No timer: tokens are topped up lazily from the elapsed time when take() is called, so an
 * idle connection costs nothing.
 */
export class TokenBucket {
  private tokens: number;
  private last: number;

  constructor(
    private readonly capacity: number,
    private readonly refillPerSecond: number,
    private readonly now: () => number = () => performance.now(),
  ) {
    this.tokens = capacity;
    this.last = now();
  }

  /** Takes one token. false = rate limited. */
  take(): boolean {
    this.refill();
    if (this.tokens < 1) return false;
    this.tokens -= 1;
    return true;
  }

  get available(): number {
    this.refill();
    return this.tokens;
  }

  private refill(): void {
    const now = this.now();
    const elapsedSeconds = (now - this.last) / 1000;
    this.last = now;
    this.tokens = Math.min(this.capacity, this.tokens + elapsedSeconds * this.refillPerSecond);
  }
}
