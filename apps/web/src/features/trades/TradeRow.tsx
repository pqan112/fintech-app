import { memo, type ComponentType } from 'react';
import type { TradeCreated } from '@fintech/shared';
import { useRenderCount } from '../../store/metrics-store';

/**
 * One row of the tape. Its only prop is the trade object, and the tape store keeps old trade
 * objects (same reference), so memo() can tell "this row did not change" with one Object.is.
 *
 * Two exports on purpose, to compare in the UI: same component, with and without memo.
 */
function TradeRowView({ trade }: { trade: TradeCreated }) {
  useRenderCount('TradeRow');
  return (
    <div className={`tape-row ${trade.side === 'BUY' ? 'ok' : 'error'}`}>
      <span>{trade.symbol}</span>
      <span>{trade.side}</span>
      <span>{trade.price}</span>
      <span>{trade.quantity}</span>
    </div>
  );
}

export const TradeRow = TradeRowView;
export const MemoTradeRow = memo(TradeRowView);
export type TradeRowComponent = ComponentType<{ trade: TradeCreated }>;
