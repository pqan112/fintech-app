import { useEffect, useLayoutEffect, useRef } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { PAGINATION_MODES, type WidgetPropsOf } from '@fintech/shared';
import { realtime } from '../../../realtime/runtime';
import { useMetrics, useRenderCount } from '../../../store/metrics-store';
import { useTransactionRows, useTransactionsStore } from '../../../store/transactions-store';
import { TransactionRow } from '../../transactions/TransactionRow';

/** Must match .tx-row height in index.css. */
const ROW_HEIGHT = 22;
const OVERSCAN = 10;
/** Start loading the next page this many rows BEFORE the end, so the user rarely waits. */
const PREFETCH_ROWS = 20;

/**
 * Lesson 12: transaction history, all symbols, newest first.
 *   - REST pages (cursor) for the past, TRANSACTION_CREATED for new fills (TransactionSync).
 *   - Virtualized (Lesson 10): thousands of rows after a long scroll, ~visibleRows in the DOM.
 *   - Infinite scroll: the virtualizer already knows the last visible index, so "near the
 *     end" is a number comparison. (A plain list would use an IntersectionObserver on a
 *     sentinel element; with virtualization that element does not exist until it is visible.)
 */
export function TransactionHistory({ visibleRows }: WidgetPropsOf<'transaction-history'>) {
  return (
    <div className="widget transactions">
      <h3>Transaction history (Lesson 12: cursor pagination + live merge)</h3>
      <TransactionControls />
      <TransactionList visibleRows={visibleRows} />
    </div>
  );
}

/** Mode switch + counters. Re-renders with the metrics clock (4/s), not with the list. */
function TransactionControls() {
  const stats = useMetrics((m) => m.transactions);
  const mode = useTransactionsStore((s) => s.mode);
  return (
    <>
      <div className="row">
        pagination:
        {PAGINATION_MODES.map((m) => (
          <button key={m} disabled={m === mode} onClick={() => realtime.setTransactionsMode(m)}>
            {m}
          </button>
        ))}
        {mode === 'offset' && (
          <span className="error">demo of the bug: watch "duplicates" while fills arrive</span>
        )}
      </div>
      <p className="muted">
        stream transactions · status:{' '}
        <span className={stats?.status === 'LIVE' ? '' : 'error'}>{stats?.status ?? '—'}</span> ·
        last seq: {stats?.lastSeq ?? '—'} · rows: {stats?.rows ?? 0} · pages: {stats?.pages ?? 0} ·
        live: {stats?.live ?? 0} · duplicates dropped: {stats?.duplicates ?? 0} · gaps:{' '}
        {stats?.gaps ?? 0} · resets: {stats?.resets ?? 0}
      </p>
    </>
  );
}

function TransactionList({ visibleRows }: { visibleRows: number }) {
  useRenderCount('TransactionList');
  const rows = useTransactionRows();
  const hasMore = useTransactionsStore((s) => s.hasMore);
  const loadingMore = useTransactionsStore((s) => s.loadingMore);
  const error = useTransactionsStore((s) => s.error);
  const loaded = useTransactionsStore((s) => s.loaded);
  const scrollRef = useRef<HTMLDivElement>(null);

  // eslint-disable-next-line react-hooks/incompatible-library -- see TradeTape.tsx
  const virtualizer = useVirtualizer({
    // +1: the last slot is the footer ("loading…", "end of history", or an error).
    count: rows.length + 1,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: OVERSCAN,
    getItemKey: (index) => rows[index]?.id ?? 'footer',
  });
  const items = virtualizer.getVirtualItems();
  const lastIndex = items.at(-1)?.index ?? 0;

  // Infinite scroll. Runs after a render where the visible window or the list changed.
  // TransactionSync ignores the call when a page is already in flight, so this can never
  // fire two requests for the same cursor.
  useEffect(() => {
    if (hasMore && !loadingMore && !error && lastIndex >= rows.length - PREFETCH_ROWS) {
      realtime.loadMoreTransactions();
    }
  }, [lastIndex, rows.length, hasMore, loadingMore, error]);

  // Scroll anchoring: a live fill is inserted at the TOP. If the user has scrolled down to
  // read, everything would slide down one row under their eyes. Move scrollTop by the rows
  // added above, so the row they were reading stays put. At scrollTop 0 (watching live):
  // do nothing, new rows simply appear at the top.
  const firstId = useRef<string | null>(null);
  useLayoutEffect(() => {
    const el = scrollRef.current;
    const previous = firstId.current;
    firstId.current = rows[0]?.id ?? null;
    if (!el || el.scrollTop === 0 || previous === null || rows[0]?.id === previous) return;
    const shift = rows.findIndex((t) => t.id === previous);
    if (shift > 0) el.scrollTop += shift * ROW_HEIGHT;
  }, [rows]);

  return (
    <>
      <p className="muted">
        rows loaded: {rows.length} · rows in DOM: {items.length}
      </p>
      <div className="tx-row muted">
        <span>time (UTC)</span>
        <span>symbol</span>
        <span>side</span>
        <span>price</span>
        <span>qty</span>
        <span>amount</span>
      </div>
      <div ref={scrollRef} className="tape" style={{ height: visibleRows * ROW_HEIGHT }}>
        <div style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
          <div style={{ transform: `translateY(${items[0]?.start ?? 0}px)` }}>
            {items.map((item) => {
              const tx = rows[item.index];
              if (tx) return <TransactionRow key={item.key} tx={tx} />;
              return (
                <div key="footer" className="tx-row tx-footer muted">
                  {error ? (
                    <span className="error">
                      {error} <button onClick={realtime.retryTransactions}>retry</button>
                    </span>
                  ) : !loaded || loadingMore ? (
                    'loading…'
                  ) : hasMore ? (
                    ''
                  ) : (
                    `end of history (${rows.length} rows)`
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </>
  );
}
