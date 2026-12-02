import { create } from 'zustand';
import type { TransactionView } from '../realtime/transaction-sync';

/**
 * Lesson 12: written by TransactionSync (REST pages + TRANSACTION_CREATED).
 * Its own store: a market tick or an order change never wakes the history list.
 */
const INITIAL: TransactionView = {
  rows: [],
  hasMore: false,
  loadingMore: false,
  error: null,
  mode: 'cursor',
  loaded: false,
};

export const useTransactionsStore = create<TransactionView>()(() => INITIAL);

export const transactionsActions = {
  setView: (view: TransactionView) => useTransactionsStore.setState(view),
  reset: () => useTransactionsStore.setState(INITIAL, true),
};

export const useTransactionRows = () => useTransactionsStore((s) => s.rows);
