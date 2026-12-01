import {
  SYMBOLS,
  isMarketStreamEvent,
  marketStream,
  type MarketStreamEvent,
  type MarketSymbol,
  type ServerEvent,
} from '@fintech/shared';
import type { CommandInput } from './connection-manager';
import { SequenceTracker } from './sequence-tracker';

/**
 * Lesson 05: makes each market stream gap-free and duplicate-free before the app sees it.
 *
 *   event ─► tracker.check ─┬─ first / in-order ─► apply (emit) ─► drain pending
 *                           ├─ duplicate ────────► drop, count
 *                           └─ gap ──────────────► keep it in pending, send RESYNC{fromSeq: expected}
 *                                                  status RECOVERING
 *
 *   while RECOVERING, replayed frames are ordinary frames: in-order ones apply, pending
 *   ones apply as soon as the hole before them is filled.
 *   REPLAY_COMPLETE ─► LIVE (or a new RESYNC if a hole is still there)
 *   MARKET_SNAPSHOT ─► jump to snapshot.seq, drop pending ≤ that seq, LIVE
 *
 * Control frames (WELCOME, PONG...) pass straight through: they have no replay.
 */
export type StreamStatus = 'LIVE' | 'RECOVERING';

export interface StreamStats {
  status: StreamStatus;
  lastSeq: number | null;
  /** Live frames held back while waiting for the missing ones. */
  pending: number;
}

export interface SyncStats {
  gaps: number;
  duplicates: number;
  replays: number;
  snapshots: number;
  streams: Record<MarketSymbol, StreamStats>;
}

export type SyncNotice =
  | {
      kind: 'gap';
      symbol: MarketSymbol;
      expected: number;
      received: number;
      requestId: string | null;
    }
  | { kind: 'duplicate'; symbol: MarketSymbol; expected: number; received: number }
  | { kind: 'replayed'; symbol: MarketSymbol; fromSeq: number; toSeq: number }
  | { kind: 'snapshot'; symbol: MarketSymbol; seq: number }
  | { kind: 'epoch-changed' }
  | { kind: 'pending-overflow'; symbol: MarketSymbol };

/** Above this many held-back frames, drop them: the next replay/snapshot heals anyway. */
export const MAX_PENDING = 5000;

interface StreamState {
  status: StreamStatus;
  pending: Map<number, MarketStreamEvent>;
  /** requestId of the RESYNC in flight; replies with another id are stale and ignored. */
  requestId: string | null;
}

type Send = (command: CommandInput) => string;

export class StreamSync {
  private readonly tracker = new SequenceTracker();
  private readonly states = new Map<MarketSymbol, StreamState>(
    SYMBOLS.map((symbol) => [symbol, newState()]),
  );
  private epoch: string | null = null;
  private counters = { gaps: 0, duplicates: 0, replays: 0, snapshots: 0 };
  private readonly eventListeners = new Set<(event: ServerEvent) => void>();
  private readonly noticeListeners = new Set<(notice: SyncNotice) => void>();

  constructor(private readonly send: Send) {}

  /** Events the app may apply: in order, no duplicates, snapshots only when they are current. */
  onEvent(listener: (event: ServerEvent) => void): () => void {
    this.eventListeners.add(listener);
    return () => this.eventListeners.delete(listener);
  }

  onNotice(listener: (notice: SyncNotice) => void): () => void {
    this.noticeListeners.add(listener);
    return () => this.noticeListeners.delete(listener);
  }

  handle(event: ServerEvent): void {
    if (isMarketStreamEvent(event)) {
      this.onMarketEvent(event);
      return;
    }
    switch (event.type) {
      case 'WELCOME':
        // A new epoch = the server restarted and its seq started again at 1.
        // Our "last seq 5000" means nothing now: forget it, or seq 1..5000 look like duplicates.
        if (this.epoch !== null && event.payload.epoch !== this.epoch) {
          this.tracker.reset();
          for (const symbol of SYMBOLS) this.states.set(symbol, newState());
          this.notify({ kind: 'epoch-changed' });
        }
        this.epoch = event.payload.epoch;
        break;
      case 'SUBSCRIBED':
      case 'UNSUBSCRIBED':
        // Not subscribed any more = we do not want its history. Next time starts fresh.
        for (const symbol of SYMBOLS) {
          if (!event.payload.subscriptions.includes(symbol)) this.forget(symbol);
        }
        break;
      case 'REPLAY_COMPLETE': {
        const state = this.stateOf(event.payload.symbol);
        if (state.requestId !== event.payload.requestId) break; // stale reply
        this.counters.replays += 1;
        this.notify({ kind: 'replayed', ...pick(event.payload) });
        this.finishRecovery(event.payload.symbol);
        break;
      }
      case 'MARKET_SNAPSHOT': {
        const { symbol, seq, requestId } = event.payload;
        const state = this.stateOf(symbol);
        // A stale snapshot could roll the view BACK to an older state: never apply it.
        if (state.requestId !== requestId) return;
        this.counters.snapshots += 1;
        this.tracker.advance(marketStream(symbol), seq);
        this.emit(event); // the app replaces its quote/book with the snapshot
        this.notify({ kind: 'snapshot', symbol, seq });
        this.finishRecovery(symbol);
        return;
      }
      default:
        break;
    }
    this.emit(event);
  }

  /**
   * The socket is gone. Requests in flight will never be answered and held frames are from
   * a dead socket. Keep lastSeq: the first frame on the next socket reveals the hole.
   */
  connectionLost(): void {
    for (const state of this.states.values()) {
      state.status = 'LIVE';
      state.pending.clear();
      state.requestId = null;
    }
  }

  getStats(): SyncStats {
    const streams = {} as Record<MarketSymbol, StreamStats>;
    for (const symbol of SYMBOLS) {
      const state = this.stateOf(symbol);
      streams[symbol] = {
        status: state.status,
        lastSeq: this.tracker.lastSeq(marketStream(symbol)) ?? null,
        pending: state.pending.size,
      };
    }
    return { ...this.counters, streams };
  }

  // ---------------------------------------------------------------- internals

  private onMarketEvent(event: MarketStreamEvent): void {
    const symbol = event.payload.symbol;
    const state = this.stateOf(symbol);
    const verdict = this.tracker.check(event.stream, event.seq);
    switch (verdict.kind) {
      case 'first':
      case 'in-order':
        this.apply(event);
        if (state.status === 'RECOVERING') this.drainPending(symbol);
        return;
      case 'duplicate':
        this.counters.duplicates += 1;
        this.notify({
          kind: 'duplicate',
          symbol,
          expected: verdict.expected,
          received: verdict.received,
        });
        return;
      case 'gap':
        this.hold(symbol, event);
        if (state.status === 'LIVE') {
          this.counters.gaps += 1;
          const requestId = this.requestResync(symbol, verdict.expected);
          this.notify({
            kind: 'gap',
            symbol,
            expected: verdict.expected,
            received: verdict.received,
            requestId,
          });
        }
        return;
    }
  }

  private apply(event: MarketStreamEvent): void {
    this.tracker.advance(event.stream, event.seq);
    this.emit(event);
  }

  /** Applies held frames as long as they continue the sequence without a hole. */
  private drainPending(symbol: MarketSymbol): void {
    const state = this.stateOf(symbol);
    const stream = marketStream(symbol);
    for (const seq of [...state.pending.keys()]) {
      if (seq <= (this.tracker.lastSeq(stream) ?? 0)) state.pending.delete(seq); // now a duplicate
    }
    for (;;) {
      const next = (this.tracker.lastSeq(stream) ?? 0) + 1;
      const event = state.pending.get(next);
      if (!event) return;
      state.pending.delete(next);
      this.apply(event);
    }
  }

  private finishRecovery(symbol: MarketSymbol): void {
    const state = this.stateOf(symbol);
    this.drainPending(symbol);
    state.requestId = null;
    if (state.pending.size === 0) {
      state.status = 'LIVE';
      return;
    }
    // Still a hole (e.g. a replayed frame was lost too): ask again from where we are.
    this.counters.gaps += 1;
    const expected = (this.tracker.lastSeq(marketStream(symbol)) ?? 0) + 1;
    const received = Math.min(...state.pending.keys());
    const requestId = this.requestResync(symbol, expected);
    this.notify({ kind: 'gap', symbol, expected, received, requestId });
  }

  private requestResync(symbol: MarketSymbol, fromSeq: number): string | null {
    const state = this.stateOf(symbol);
    state.status = 'RECOVERING';
    try {
      state.requestId = this.send({ type: 'RESYNC', payload: { symbol, fromSeq } });
    } catch {
      // Socket not open: connectionLost() follows and the next socket detects the gap again.
      state.requestId = null;
    }
    return state.requestId;
  }

  private hold(symbol: MarketSymbol, event: MarketStreamEvent): void {
    const state = this.stateOf(symbol);
    if (state.pending.size >= MAX_PENDING) {
      state.pending.clear();
      this.notify({ kind: 'pending-overflow', symbol });
    }
    state.pending.set(event.seq, event);
  }

  private forget(symbol: MarketSymbol): void {
    this.tracker.reset(marketStream(symbol));
    this.states.set(symbol, newState());
  }

  private stateOf(symbol: MarketSymbol): StreamState {
    let state = this.states.get(symbol);
    if (!state) {
      state = newState();
      this.states.set(symbol, state);
    }
    return state;
  }

  private emit(event: ServerEvent): void {
    for (const listener of this.eventListeners) listener(event);
  }

  private notify(notice: SyncNotice): void {
    for (const listener of this.noticeListeners) listener(notice);
  }
}

function newState(): StreamState {
  return { status: 'LIVE', pending: new Map(), requestId: null };
}

function pick(p: { symbol: MarketSymbol; fromSeq: number; toSeq: number }) {
  return { symbol: p.symbol, fromSeq: p.fromSeq, toSeq: p.toSeq };
}
