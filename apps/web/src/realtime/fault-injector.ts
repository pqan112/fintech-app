import { isMarketStreamEvent, type ServerEvent } from '@fintech/shared';

/**
 * Lesson 05 debug control: damages the MARKET stream on purpose, between the socket and
 * StreamSync, so gap detection and recovery have something to do.
 *
 *   drop:  a market frame vanishes            → the next one shows a GAP
 *   delay: a market frame is held for a while → frames behind it overtake it (GAP),
 *                                               and when it finally arrives it is a DUPLICATE
 *
 * Control frames (PONG, REPLAY_COMPLETE...) are never touched, so the heartbeat and the
 * recovery protocol itself keep working. Real networks do not choose like that: it keeps
 * the demo readable.
 */
export interface FaultSettings {
  /** 0..1: share of market frames thrown away. */
  dropRate: number;
  /** 0..1: share of market frames held back. */
  delayRate: number;
  /** A held frame waits a random time in [0, delayMaxMs). */
  delayMaxMs: number;
}

export const NO_FAULTS: FaultSettings = { dropRate: 0, delayRate: 0, delayMaxMs: 0 };
export const DROP_FAULT = { dropRate: 0.05 };
export const DELAY_FAULT = { delayRate: 0.1, delayMaxMs: 500 };

export interface FaultStats {
  dropped: number;
  delayed: number;
}

export class FaultInjector {
  private settings: FaultSettings = NO_FAULTS;
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();
  private stats: FaultStats = { dropped: 0, delayed: 0 };

  constructor(
    private readonly deliver: (event: ServerEvent) => void,
    private readonly random: () => number = Math.random,
  ) {}

  configure(patch: Partial<FaultSettings>): void {
    this.settings = { ...this.settings, ...patch };
  }

  getSettings(): FaultSettings {
    return this.settings;
  }

  getStats(): FaultStats {
    return { ...this.stats };
  }

  handle(event: ServerEvent): void {
    const { dropRate, delayRate, delayMaxMs } = this.settings;
    if (!isMarketStreamEvent(event)) {
      this.deliver(event);
      return;
    }
    if (dropRate > 0 && this.random() < dropRate) {
      this.stats.dropped += 1;
      return;
    }
    if (delayRate > 0 && this.random() < delayRate) {
      this.stats.delayed += 1;
      const timer = setTimeout(() => {
        this.timers.delete(timer);
        this.deliver(event);
      }, this.random() * delayMaxMs);
      this.timers.add(timer);
      return;
    }
    this.deliver(event);
  }

  /** Cleanup: a held frame must not be delivered after unmount. */
  dispose(): void {
    for (const timer of this.timers) clearTimeout(timer);
    this.timers.clear();
  }
}
