import { memo } from 'react';
import type { Transaction } from '@fintech/shared';

/**
 * One history line. Its only prop is the transaction (immutable, keyed by id), so memo
 * skips it whenever the list changes around it: a live fill at the top, an older page at
 * the bottom. Time is shown in UTC straight from the ISO string (no Date per row).
 */
export const TransactionRow = memo(function TransactionRow({ tx }: { tx: Transaction }) {
  return (
    <div className="tx-row">
      <span className="muted">
        {tx.createdAt.slice(5, 10)} {tx.createdAt.slice(11, 23)}
      </span>
      <span>{tx.symbol}</span>
      <span className={tx.side === 'BUY' ? 'ok' : 'error'}>{tx.side}</span>
      <span>{tx.price}</span>
      <span>{tx.quantity}</span>
      <span>{tx.amount}</span>
    </div>
  );
});
