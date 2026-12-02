import {
  compareTransactionsNewestFirst,
  TRANSACTIONS_PAGE_LIMIT,
  type PaginationMode,
  type Transaction,
  type TransactionsPage,
  type TransactionStreamEvent,
} from '@fintech/shared';
import { backoffDelay } from './backoff';
import { mergeNewestFirst } from './transaction-list';

/**
 * Lesson 12: transaction history = REST pages (the past) + TRANSACTION_CREATED (the present).
 *
 *            newest ┌──────────────────────┐
 *   live events ──► │ TRANSACTION_CREATED  │  WebSocket, seq-checked, merged at the top
 *                   ├──────────────────────┤
 *   head page   ──► │ GET ?limit=50        │  on every new socket and after a seq gap
 *                   ├──────────────────────┤
 *   older pages ──► │ GET ?cursor=…        │  infinite scroll: loadMore()
 *            oldest └──────────────────────┘
 *
 * Differences with OrderSync (Lesson 06), on purpose:
 *  - OrderSync REPLACES its list with each snapshot (the snapshot is the whole truth).
 *    Here a head page is only the newest 50 rows; replacing would throw away the older pages
 *    the user scrolled to. So the head page is MERGED (dedupe by id, insert by sort key).
 *  - Exception, the "hole": if the head page does not reach down to the newest row we
 *    already have (more than 50 fills happened while we were offline), the rows in between
 *    are unknown. Merging would show a list that LOOKS complete but is not. Then we reset:
 *    the list becomes the head page, and scrolling loads the rest again.
 *
 * Seq handling is the same as OrderSync: hold events while the head page loads, gap =
 * refetch the head. Applying the same transaction twice is harmless (dedupe by id).
 */
export type TransactionSyncStatus = 'IDLE' | 'SYNCING' | 'LIVE';

/** What the UI shows. */
export interface TransactionView {
  rows: readonly Transaction[];
  /** false until the first head page arrived, then the server's hasMore of the deepest page. */
  hasMore: boolean;
  loadingMore: boolean;
  /** Last loadMore() error. Infinite scroll stops until the user retries. */
  error: string | null;
  mode: PaginationMode;
  /** false until the first head page arrived. */
  loaded: boolean;
}

export interface TransactionSyncStats {
  status: TransactionSyncStatus;
  mode: PaginationMode;
  lastSeq: number | null;
  rows: number;
  buffered: number;
  /** REST pages received (head + older). */
  pages: number;
  /** Live events merged into the list. */
  live: number;
  /** Rows dropped because their id was already in the list (any source). */
  duplicates: number;
  gaps: number;
  /** Head pages that did not connect to the list (the "hole" case). */
  resets: number;
}

export type TransactionNotice =
  | { kind: 'head'; seq: number; rows: number; added: number; duplicates: number; reset: boolean }
  | { kind: 'page'; rows: number; added: number; duplicates: number; hasMore: boolean }
  | { kind: 'gap'; expected: number; received: number }
  | { kind: 'fetch-failed'; what: 'head' | 'page'; error: string; retryInMs: number | null };

export interface PageRequest {
  /** null = the newest page. */
  cursor: string | null;
  /** Only read for the first page: later pages carry their mode inside the cursor. */
  mode: PaginationMode;
  limit: number;
}

export type FetchTransactionsPage = (
  request: PageRequest,
  signal: AbortSignal,
) => Promise<TransactionsPage>;

export interface TransactionSyncOptions {
  pageSize?: number;
  retryDelay?: (attempt: number) => number;
}

const MAX_BUFFERED = 1000;
const HEAD_BACKOFF = { baseMs: 500, maxMs: 10_000 };

export class TransactionSync {
  private status: TransactionSyncStatus = 'IDLE';
  private mode: PaginationMode = 'cursor';
  private lastSeq: number | null = null;
  private rows: readonly Transaction[] = [];
  private loaded = false;
  private nextCursor: string | null = null;
  private hasMore = false;
  private error: string | null = null;
  /**
   * +1 whenever the list is thrown away (mode switch, hole reset). An older-page response
   * from a previous generation continues a list that no longer exists: it is ignored.
   */
  private generation = 0;
  private readonly buffer = new Map<number, TransactionStreamEvent>();
  private head: AbortController | null = null;
  private more: AbortController | null = null;
  private headAttempt = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private counters = { pages: 0, live: 0, duplicates: 0, gaps: 0, resets: 0 };
  private readonly changeListeners = new Set<(view: TransactionView) => void>();
  private readonly noticeListeners = new Set<(notice: TransactionNotice) => void>();
  private readonly pageSize: number;
  private readonly retryDelay: (attempt: number) => number;

  constructor(
    private readonly fetchPage: FetchTransactionsPage,
    options: TransactionSyncOptions = {},
  ) {
    this.pageSize = options.pageSize ?? TRANSACTIONS_PAGE_LIMIT;
    this.retryDelay = options.retryDelay ?? ((attempt) => backoffDelay(attempt, HEAD_BACKOFF));
  }

  onChange(listener: (view: TransactionView) => void): () => void {
    this.changeListeners.add(listener);
    return () => this.changeListeners.delete(listener);
  }

  onNotice(listener: (notice: TransactionNotice) => void): () => void {
    this.noticeListeners.add(listener);
    return () => this.noticeListeners.delete(listener);
  }

  /** A new socket is open (WELCOME): fetch the newest page, hold live events meanwhile. */
  start(): void {
    this.buffer.clear();
    this.syncHead();
  }

  handle(event: TransactionStreamEvent): void {
    if (this.status !== 'LIVE' || this.lastSeq === null) {
      this.hold(event);
      return;
    }
    const expected = this.lastSeq + 1;
    if (event.seq < expected) {
      this.counters.duplicates += 1; // old seq: already applied
      return;
    }
    if (event.seq > expected) {
      this.counters.gaps += 1;
      this.notify({ kind: 'gap', expected, received: event.seq });
      this.hold(event);
      this.syncHead();
      return;
    }
    this.applyLive(event);
    this.emitChange();
  }

  /**
   * Infinite scroll: fetch the page after the oldest row we have. Returns false when there is
   * nothing to do (not loaded yet, no more pages, a request already in flight, or an error
   * the user has not retried). At most ONE older-page request at a time: two parallel
   * requests with the same cursor would fetch the same page twice.
   */
  loadMore(): boolean {
    if (!this.loaded || !this.hasMore || this.more !== null || this.nextCursor === null) {
      return false;
    }
    this.error = null;
    const controller = new AbortController();
    this.more = controller;
    const generation = this.generation;
    this.emitChange(); // loadingMore: true
    this.fetchPage(
      { cursor: this.nextCursor, mode: this.mode, limit: this.pageSize },
      controller.signal,
    ).then(
      (page) => {
        if (this.more !== controller) return;
        this.more = null;
        if (generation !== this.generation) return; // the list was reset meanwhile
        const merged = this.merge(page.data);
        this.nextCursor = page.nextCursor;
        this.hasMore = page.hasMore;
        this.counters.pages += 1;
        this.notify({
          kind: 'page',
          rows: page.data.length,
          added: merged.added,
          duplicates: merged.duplicates,
          hasMore: page.hasMore,
        });
        this.emitChange();
      },
      (err: unknown) => {
        if (this.more !== controller) return;
        this.more = null;
        this.error = err instanceof Error ? err.message : String(err);
        this.notify({ kind: 'fetch-failed', what: 'page', error: this.error, retryInMs: null });
        this.emitChange();
      },
    );
    return true;
  }

  /** Clears a loadMore() error so infinite scroll may try again. */
  retry(): void {
    this.error = null;
    this.loadMore();
  }

  /** Debug: switch cursor ↔ offset. The list starts over from the newest page. */
  setMode(mode: PaginationMode): void {
    if (mode === this.mode) return;
    this.mode = mode;
    this.resetList([]);
    this.loaded = false;
    this.emitChange();
    this.syncHead();
  }

  connectionLost(): void {
    this.cancelHead();
    this.buffer.clear();
    this.status = 'IDLE';
    // Rows stay on screen. An older-page request may finish: REST does not need the socket.
  }

  dispose(): void {
    this.cancelHead();
    this.more?.abort();
    this.more = null;
  }

  getView(): TransactionView {
    return {
      rows: this.rows,
      hasMore: this.hasMore,
      loadingMore: this.more !== null,
      error: this.error,
      mode: this.mode,
      loaded: this.loaded,
    };
  }

  getStats(): TransactionSyncStats {
    return {
      status: this.status,
      mode: this.mode,
      lastSeq: this.lastSeq,
      rows: this.rows.length,
      buffered: this.buffer.size,
      ...this.counters,
    };
  }

  // ---------------------------------------------------------------- internals

  private syncHead(): void {
    this.cancelHead();
    this.status = 'SYNCING';
    const controller = new AbortController();
    this.head = controller;
    this.fetchPage({ cursor: null, mode: this.mode, limit: this.pageSize }, controller.signal).then(
      (page) => {
        if (this.head !== controller) return; // aborted or replaced: stale
        this.head = null;
        this.headAttempt = 0;
        this.applyHead(page);
      },
      (err: unknown) => {
        if (this.head !== controller) return;
        this.head = null;
        const retryInMs = this.retryDelay(this.headAttempt);
        this.headAttempt += 1;
        this.notify({
          kind: 'fetch-failed',
          what: 'head',
          error: err instanceof Error ? err.message : String(err),
          retryInMs,
        });
        this.retryTimer = setTimeout(() => {
          this.retryTimer = null;
          this.syncHead();
        }, retryInMs);
      },
    );
  }

  private applyHead(page: TransactionsPage): void {
    this.counters.pages += 1;
    const oldestOfPage = page.data.at(-1);
    const newestKnown = this.rows[0];
    // The hole: the page has older rows on the server (hasMore) but its oldest row is still
    // NEWER than everything we hold. Rows between the two are unknown.
    const hole =
      this.loaded &&
      page.hasMore &&
      oldestOfPage !== undefined &&
      newestKnown !== undefined &&
      compareTransactionsNewestFirst(oldestOfPage, newestKnown) < 0;
    // First page of this list (or an empty list): the page also brings the cursor.
    const fresh = !this.loaded || this.rows.length === 0 || hole;

    let added: number;
    let duplicates: number;
    if (fresh) {
      if (hole) this.counters.resets += 1;
      this.resetList(page.data);
      this.nextCursor = page.nextCursor;
      this.hasMore = page.hasMore;
      this.loaded = true;
      added = page.data.length;
      duplicates = 0;
    } else {
      // Overlaps what we have: merge, keep OUR cursor (it points deeper than the head's).
      ({ added, duplicates } = this.merge(page.data));
    }
    this.lastSeq = page.seq;

    // Held live events: ≤ page.seq are inside the page already (merge would drop them as
    // duplicates anyway); > page.seq are applied in order.
    for (const seq of [...this.buffer.keys()]) {
      if (seq <= page.seq) {
        this.buffer.delete(seq);
        this.counters.duplicates += 1;
      }
    }
    for (;;) {
      const next = this.buffer.get(this.lastSeq + 1);
      if (!next) break;
      this.buffer.delete(next.seq);
      this.applyLive(next);
    }
    this.notify({
      kind: 'head',
      seq: page.seq,
      rows: page.data.length,
      added,
      duplicates,
      reset: hole,
    });
    this.emitChange();

    if (this.buffer.size === 0) {
      this.status = 'LIVE';
      return;
    }
    // Held events left = a hole in seq after the page (e.g. a burned Postgres seq). Ask again.
    this.counters.gaps += 1;
    this.notify({
      kind: 'gap',
      expected: this.lastSeq + 1,
      received: Math.min(...this.buffer.keys()),
    });
    this.syncHead();
  }

  private applyLive(event: TransactionStreamEvent): void {
    const { added } = this.merge([event.payload]);
    if (added) this.counters.live += 1;
    this.lastSeq = event.seq;
  }

  private merge(incoming: readonly Transaction[]) {
    const result = mergeNewestFirst(this.rows, incoming);
    this.rows = result.rows;
    this.counters.duplicates += result.duplicates;
    return result;
  }

  /** Throws the list away: older-page responses still in flight belong to the old list. */
  private resetList(rows: readonly Transaction[]): void {
    this.generation += 1;
    this.more?.abort();
    this.more = null;
    this.error = null;
    this.rows = rows;
    this.nextCursor = null;
    this.hasMore = false;
  }

  private hold(event: TransactionStreamEvent): void {
    if (this.buffer.size >= MAX_BUFFERED) this.buffer.clear();
    this.buffer.set(event.seq, event);
  }

  private cancelHead(): void {
    this.head?.abort();
    this.head = null;
    if (this.retryTimer !== null) clearTimeout(this.retryTimer);
    this.retryTimer = null;
  }

  private emitChange(): void {
    const view = this.getView();
    for (const listener of this.changeListeners) listener(view);
  }

  private notify(notice: TransactionNotice): void {
    for (const listener of this.noticeListeners) listener(notice);
  }
}
