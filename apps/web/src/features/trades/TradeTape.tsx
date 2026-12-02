import { useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import type { TradeCreated } from '@fintech/shared';
import { useRenderCount } from '../../store/metrics-store';
import { TAPE_LIMIT, useTape } from '../../store/trade-tape-store';
import { MemoTradeRow, TradeRow, type TradeRowComponent } from './TradeRow';

/** Fixed row height (px). Must match .tape-row in index.css. */
const ROW_HEIGHT = 22;
/** Rows rendered above and below the visible ones, so a fast scroll shows no blank gap. */
const OVERSCAN = 10;

/**
 * Lesson 10: up to 10 000 trades, all symbols, newest first.
 * Two switches to measure the four combinations (see Renders + Render time tables, and FPS):
 *  - virtualized: only the rows in view exist in the DOM (~14 visible + overscan);
 *  - memo rows:   a row whose trade did not change skips rendering.
 * The view switches are local UI state (useState): nothing else needs them.
 */
export function TradeTape() {
  useRenderCount('TradeTape');
  const trades = useTape();
  const [virtualized, setVirtualized] = useState(true);
  const [memoRows, setMemoRows] = useState(true);
  const Row = memoRows ? MemoTradeRow : TradeRow;
  return (
    <>
      <div className="row">
        <label>
          <input
            type="checkbox"
            checked={virtualized}
            onChange={(e) => setVirtualized(e.target.checked)}
          />{' '}
          virtualized
        </label>
        <label>
          <input
            type="checkbox"
            checked={memoRows}
            onChange={(e) => setMemoRows(e.target.checked)}
          />{' '}
          memo rows
        </label>
        <span className="muted">
          {trades.length} / {TAPE_LIMIT} trades
        </span>
      </div>
      {virtualized ? (
        <VirtualTape trades={trades} Row={Row} />
      ) : (
        <PlainTape trades={trades} Row={Row} />
      )}
    </>
  );
}

interface TapeProps {
  trades: readonly TradeCreated[];
  Row: TradeRowComponent;
}

/** Every trade becomes DOM. 10 000 rows × 5 elements = 50 000 nodes. */
function PlainTape({ trades, Row }: TapeProps) {
  return (
    <>
      <p className="muted">rows in DOM: {trades.length}</p>
      <div className="tape">
        {trades.map((t) => (
          <Row key={t.tradeId} trade={t} />
        ))}
      </div>
    </>
  );
}

/**
 * @tanstack/react-virtual computes WHICH rows are visible from scrollTop; we decide HOW to
 * draw them. A spacer of the full height keeps the scrollbar right. The visible rows sit in
 * normal flow inside one block moved down by the first row's offset. So a row's only prop is
 * its trade: no per-row `top` that would change on every scroll and defeat memo.
 */
function VirtualTape({ trades, Row }: TapeProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  // The rule warns that React Compiler cannot auto-memoize around this hook. This repo does
  // not use React Compiler, and we pass nothing from the virtualizer to memo'd children.
  // eslint-disable-next-line react-hooks/incompatible-library
  const virtualizer = useVirtualizer({
    count: trades.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: OVERSCAN,
    // Key by trade, not by index: after a prepend, the row showing trade t42 is still
    // "t42", so React (and memo) reuse it instead of re-rendering every position.
    getItemKey: (index) => trades[index]!.tradeId,
  });
  const items = virtualizer.getVirtualItems();
  return (
    <>
      <p className="muted">rows in DOM: {items.length}</p>
      <div ref={scrollRef} className="tape">
        <div style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
          <div style={{ transform: `translateY(${items[0]?.start ?? 0}px)` }}>
            {items.map((item) => (
              <Row key={item.key} trade={trades[item.index]!} />
            ))}
          </div>
        </div>
      </div>
    </>
  );
}
