import { create } from 'zustand';
import type { MarketRate, MarketSymbol } from '@fintech/shared';
import { INITIAL_SNAPSHOT, type ConnectionSnapshot } from '../realtime/connection-manager';
import { DEFAULT_FLUSH_MODE, type FlushMode } from '../realtime/flush-scheduler';

export interface LogEntry {
  id: number;
  direction: 'in' | 'out' | 'system' | 'error';
  text: string;
  at: string;
}

/** Debug controls of Lesson 05. */
export interface FaultToggles {
  drop: boolean;
  delay: boolean;
}

export interface ConnectionStoreState {
  connection: ConnectionSnapshot;
  clientId: string | null;
  serverTime: string | null;
  /** Last seq of the per-connection "control" stream. Market streams are in the metrics. */
  lastControlSeq: number | null;
  subscriptions: MarketSymbol[];
  rate: MarketRate | null;
  faults: FaultToggles;
  /** Lesson 09: when market batches are written to the store. */
  flushMode: FlushMode;
  log: LogEntry[];
}

const MAX_LOG = 20;

const INITIAL: ConnectionStoreState = {
  connection: INITIAL_SNAPSHOT,
  clientId: null,
  serverTime: null,
  lastControlSeq: null,
  subscriptions: [],
  rate: null,
  faults: { drop: false, delay: false },
  flushMode: DEFAULT_FLUSH_MODE,
  log: [],
};

/** Lesson 07: session state (socket, control stream, debug log), outside React. */
export const useConnectionStore = create<ConnectionStoreState>()(() => INITIAL);

let nextLogId = 0;

export const connectionActions = {
  /** Merges a partial state (Zustand's setState merges one level deep). */
  patch: (patch: Partial<ConnectionStoreState>) => useConnectionStore.setState(patch),
  appendLog: (direction: LogEntry['direction'], text: string) => {
    const entry = { id: nextLogId++, direction, text, at: new Date().toLocaleTimeString() };
    useConnectionStore.setState((s) => ({ log: [entry, ...s.log].slice(0, MAX_LOG) }));
  },
  reset: () => useConnectionStore.setState(INITIAL, true),
};

// Selectors return primitives where they can: a boolean only changes when the answer changes,
// so the buttons re-render on CONNECTED ↔ not CONNECTED, not on every RTT update.
/** Commands need a usable socket. RESYNCING is open too, but the app is not live yet. */
export const useIsOpen = () => useConnectionStore((s) => s.connection.state === 'CONNECTED');
export const useHasSocket = () =>
  useConnectionStore(
    (s) => s.connection.state === 'CONNECTED' || s.connection.state === 'RESYNCING',
  );
export const useIsSubscribed = (symbol: MarketSymbol) =>
  useConnectionStore((s) => s.subscriptions.includes(symbol));
