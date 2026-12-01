import {
  SYMBOLS,
  isMarketStreamEvent,
  marketStream,
  type MarketSnapshotResponse,
  type MarketStreamEvent,
  type MarketSymbol,
  type ServerEvent,
} from '@fintech/shared';
import { backoffDelay } from './backoff';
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
 *
 * Lesson 06: the full state comes from REST, the changes from the WebSocket.
 *
 *   SUBSCRIBED (stream unknown) ──┐
 *   REPLAY_UNAVAILABLE ───────────┴─► SYNCING: hold EVERY frame, GET /api/market/snapshot
 *                                     snapshot arrives ─► state = snapshot, lastSeq = snapshot.seq
 *                                                     ─► held frames ≤ seq: dropped (already inside)
 *                                                     ─► held frames > seq: applied in order ─► LIVE
 *
 * Subscribe FIRST, fetch SECOND: frames that happen while the request is in flight are held,
 * not lost. Fetch first and subscribe after, and whatever happened in between is gone.
 *
 * Control frames (WELCOME, PONG...) pass straight through: they have no replay.
 */
export type StreamStatus = 'SYNCING' | 'LIVE' | 'RECOVERING';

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
  /** Held frames thrown away because the snapshot already contained them. */
  droppedBySnapshot: number;
  streams: Record<MarketSymbol, StreamStats>;
}

/** Why a snapshot was fetched. */
export type SnapshotReason = 'initial' | 'replay-unavailable';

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
  | { kind: 'replay-unavailable'; symbol: MarketSymbol; oldestSeq: number; lastSeq: number }
  | {
      kind: 'snapshot';
      symbol: MarketSymbol;
      seq: number;
      reason: SnapshotReason;
      /** Held frames dropped (seq ≤ snapshot.seq) and applied (seq > snapshot.seq). */
      dropped: number;
      applied: number;
    }
  | { kind: 'snapshot-failed'; symbol: MarketSymbol; error: string; retryInMs: number }
  | { kind: 'snapshot-ignored'; symbol: MarketSymbol; reason: 'epoch' }
  | { kind: 'epoch-changed' }
  | { kind: 'pending-overflow'; symbol: MarketSymbol };

/** Above this many held-back frames, drop them: the next replay/snapshot heals anyway. */
export const MAX_PENDING = 5000;

interface StreamState {
  status: StreamStatus;
  pending: Map<number, MarketStreamEvent>;
  /** requestId of the RESYNC in flight; replies with another id are stale and ignored. */
  requestId: string | null;
  /**
   * Lesson 06: the snapshot request in flight. A response is applied only if its controller
   * is still this one: an older, slower response could roll the view back.
   */
  fetch: AbortController | null;
  fetchAttempt: number;
  retryTimer: ReturnType<typeof setTimeout> | null;
}

type Send = (command: CommandInput) => string;
export type FetchMarketSnapshot = (
  symbol: MarketSymbol,
  signal: AbortSignal,
) => Promise<MarketSnapshotResponse>;

export interface StreamSyncOptions {
  /** Wait before retry N (0-based) of a failed snapshot request. */
  retryDelay?: (attempt: number) => number;
}

const SNAPSHOT_BACKOFF = { baseMs: 500, maxMs: 10_000 };

export class StreamSync {
  private readonly tracker = new SequenceTracker();
  private readonly states = new Map<MarketSymbol, StreamState>(
    SYMBOLS.map((symbol) => [symbol, newState()]),
  );
  private epoch: string | null = null;
  private counters = { gaps: 0, duplicates: 0, replays: 0, snapshots: 0, droppedBySnapshot: 0 };
  private readonly eventListeners = new Set<(event: ServerEvent) => void>();
  private readonly snapshotListeners = new Set<(snapshot: MarketSnapshotResponse) => void>();
  private readonly noticeListeners = new Set<(notice: SyncNotice) => void>();
  private readonly retryDelay: (attempt: number) => number;

  constructor(
    private readonly send: Send,
    private readonly fetchSnapshot: FetchMarketSnapshot,
    options: StreamSyncOptions = {},
  ) {
    this.retryDelay = options.retryDelay ?? ((attempt) => backoffDelay(attempt, SNAPSHOT_BACKOFF));
  }

  /** Events the app may apply: in order, no duplicates. */
  onEvent(listener: (event: ServerEvent) => void): () => void {
    this.eventListeners.add(listener);
    return () => this.eventListeners.delete(listener);
  }

  /** Lesson 06: a REST snapshot to apply. Replace the symbol's quote/book with it, do not merge. */
  onSnapshot(listener: (snapshot: MarketSnapshotResponse) => void): () => void {
    this.snapshotListeners.add(listener);
    return () => this.snapshotListeners.delete(listener);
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
          for (const symbol of SYMBOLS) this.forget(symbol);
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
        // Lesson 06: a stream we know nothing about starts from a REST snapshot.
        // A stream with a lastSeq (we were here before the reconnect) does not: its first
        // frame reveals the hole and RESYNC replays it, which is much cheaper.
        for (const symbol of event.payload.subscriptions) {
          const state = this.stateOf(symbol);
          if (this.tracker.lastSeq(marketStream(symbol)) === undefined && state.status === 'LIVE') {
            this.startSnapshot(symbol, 'initial');
          }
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
      case 'REPLAY_UNAVAILABLE': {
        const { symbol, requestId, oldestSeq, lastSeq } = event.payload;
        const state = this.stateOf(symbol);
        if (state.requestId !== requestId) break; // stale reply
        state.requestId = null;
        this.notify({ kind: 'replay-unavailable', symbol, oldestSeq, lastSeq });
        this.startSnapshot(symbol, 'replay-unavailable');
        break;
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
      cancelFetch(state);
      state.fetchAttempt = 0;
      state.status = 'LIVE';
      state.pending.clear();
      state.requestId = null;
    }
  }

  /** Unmount: no request or retry timer may outlive the component. */
  dispose(): void {
    for (const state of this.states.values()) cancelFetch(state);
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
    if (state.status === 'SYNCING') {
      // Waiting for the REST snapshot: we cannot tell yet which frames it will contain.
      this.hold(symbol, event);
      return;
    }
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

  // ------------------------------------------------------------ Lesson 06: REST snapshot

  private startSnapshot(symbol: MarketSymbol, reason: SnapshotReason): void {
    const state = this.stateOf(symbol);
    cancelFetch(state);
    state.status = 'SYNCING';
    const controller = new AbortController();
    state.fetch = controller;
    this.fetchSnapshot(symbol, controller.signal).then(
      (snapshot) => {
        // forget()/connectionLost()/a newer request replaced or aborted this one: stale.
        if (this.stateOf(symbol).fetch !== controller) return;
        state.fetch = null;
        state.fetchAttempt = 0;
        this.applySnapshot(symbol, snapshot, reason);
      },
      (err: unknown) => {
        if (this.stateOf(symbol).fetch !== controller) return;
        state.fetch = null;
        const retryInMs = this.retryDelay(state.fetchAttempt);
        state.fetchAttempt += 1;
        this.notify({
          kind: 'snapshot-failed',
          symbol,
          error: err instanceof Error ? err.message : String(err),
          retryInMs,
        });
        // Frames keep being held meanwhile (MAX_PENDING protects memory).
        state.retryTimer = setTimeout(() => {
          state.retryTimer = null;
          this.startSnapshot(symbol, reason);
        }, retryInMs);
      },
    );
  }

  private applySnapshot(
    symbol: MarketSymbol,
    snapshot: MarketSnapshotResponse,
    reason: SnapshotReason,
  ): void {
    const state = this.stateOf(symbol);
    // seq values from two server processes cannot be compared. The socket of the old epoch
    // is dying anyway: the reconnect brings a new WELCOME and a new snapshot.
    if (this.epoch !== null && snapshot.epoch !== this.epoch) {
      this.notify({ kind: 'snapshot-ignored', symbol, reason: 'epoch' });
      return;
    }
    const dropped = [...state.pending.keys()].filter((seq) => seq <= snapshot.seq).length;
    const applied = state.pending.size - dropped;
    this.counters.snapshots += 1;
    this.counters.droppedBySnapshot += dropped;
    this.tracker.advance(marketStream(symbol), snapshot.seq);
    for (const listener of this.snapshotListeners) listener(snapshot);
    this.notify({ kind: 'snapshot', symbol, seq: snapshot.seq, reason, dropped, applied });
    // Drops held frames ≤ seq, applies the rest in order; a hole left → RESYNC (replay).
    this.finishRecovery(symbol);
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
    const old = this.states.get(symbol);
    if (old) cancelFetch(old);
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
  return {
    status: 'LIVE',
    pending: new Map(),
    requestId: null,
    fetch: null,
    fetchAttempt: 0,
    retryTimer: null,
  };
}

function cancelFetch(state: StreamState): void {
  state.fetch?.abort();
  state.fetch = null;
  // fetchAttempt is NOT reset here: a retry cancels the old timer, the backoff must keep growing.
  if (state.retryTimer !== null) clearTimeout(state.retryTimer);
  state.retryTimer = null;
}

function pick(p: { symbol: MarketSymbol; fromSeq: number; toSeq: number }) {
  return { symbol: p.symbol, fromSeq: p.fromSeq, toSeq: p.toSeq };
}
