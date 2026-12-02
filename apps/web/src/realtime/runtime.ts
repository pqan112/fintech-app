import {
  assertNever,
  isOrderStreamEvent,
  isTransactionStreamEvent,
  type MarketRate,
  type PaginationMode,
  type MarketSymbol,
  type ServerEvent,
} from '@fintech/shared';
import { fetchMarketSnapshot } from '../api/market';
import { candleSeries } from '../chart/candle-series';
import { fetchOrdersSnapshot } from '../api/orders';
import { fetchTransactionsPage } from '../api/transactions';
import {
  connectionActions,
  useConnectionStore,
  type FaultToggles,
} from '../store/connection-store';
import { marketActions } from '../store/market-store';
import { metrics } from '../store/metrics-store';
import { ordersActions } from '../store/orders-store';
import { TAPE_LIMIT, tapeActions } from '../store/trade-tape-store';
import { transactionsActions } from '../store/transactions-store';
import {
  ConnectionManager,
  INITIAL_SNAPSHOT,
  type CommandInput,
  type ConnectionManagerOptions,
  type ConnectionState,
} from './connection-manager';
import { describeNotice, describeOrderNotice, describeTransactionNotice } from './describe-notice';
import { DELAY_FAULT, DROP_FAULT, FaultInjector, NO_FAULTS } from './fault-injector';
import {
  browserFrameApi,
  createSchedule,
  DEFAULT_FLUSH_MODE,
  type FlushMode,
  type FrameApi,
} from './flush-scheduler';
import { startFrameCounter } from './fps-meter';
import { MarketBatcher, type AddResult } from './market-batcher';
import { OrderSync, type FetchOrdersSnapshot } from './order-sync';
import { StreamSync, type FetchMarketSnapshot } from './stream-sync';
import { TransactionSync, type FetchTransactionsPage } from './transaction-sync';
import { WsClient, type WebSocketConstructor } from './ws-client';
import { wsUrl } from './ws-url';

/** Debug buttons: three ways to break the protocol on purpose. */
export type BadFrameKind = 'bad-json' | 'unknown-type' | 'bad-payload';
const BAD_FRAMES: Record<BadFrameKind, string> = {
  'bad-json': '{ this is not json',
  'unknown-type': JSON.stringify({ type: 'BUY_EVERYTHING', requestId: 'dbg-1', payload: {} }),
  'bad-payload': JSON.stringify({
    type: 'SUBSCRIBE',
    requestId: 'dbg-2',
    payload: { symbols: ['DOGEUSDT'] },
  }),
};

/** Sync/fault counters are copied into the metrics snapshot this often, not once per frame. */
export const STATS_INTERVAL_MS = 250;

/** Everything a test may replace. The app passes nothing. */
export interface RealtimeDeps {
  url?: string;
  WebSocketImpl?: WebSocketConstructor;
  fetchMarketSnapshot?: FetchMarketSnapshot;
  fetchOrdersSnapshot?: FetchOrdersSnapshot;
  fetchTransactionsPage?: FetchTransactionsPage;
  managerOptions?: ConnectionManagerOptions;
  /** Lesson 09: requestAnimationFrame, replaced by a hand-driven one in tests. */
  frames?: FrameApi;
  flushMode?: FlushMode;
}

interface Runtime {
  manager: ConnectionManager;
  injector: FaultInjector;
  batcher: MarketBatcher;
  frames: FrameApi;
  transactionSync: TransactionSync;
  dispose: () => void;
}

/** The one running pipeline. Module state, not React state: React never owns the socket. */
let current: Runtime | null = null;

const log = connectionActions.appendLog;

/**
 * Lesson 07: the pipeline lives OUTSIDE React.
 *
 *   WsClient → ConnectionManager → FaultInjector ─┬─ StreamSync (market) ─┐
 *                                                 └─ OrderSync (orders) ──┤
 *                                                                         ▼
 *                              this file: switch on event.type → store actions
 *                                                                         ▼
 *        marketStore · ordersStore · connectionStore (Zustand) · metrics (hand-written)
 *                                                                         ▼
 *                         components, each subscribed to its own slice (selector)
 *
 * Before (Lessons 01-06) the hook useConnection did all this inside useEffect and kept the
 * results in 17 useState calls: every PRICE_UPDATE re-rendered the whole panel.
 * Now a frame only writes a store. Only components whose selected slice changed re-render.
 *
 * Lesson 07 fixed WHO re-renders. Lesson 09 fixes how OFTEN: market frames go through a
 * MarketBatcher (coalesce quotes/books, batch trades) and reach the store once per flush
 * (default: once per animation frame), not once per message:
 *
 *   network (1000/s) → processed (1000/s) → coalesced away (~940/s) → store writes (≤60/s)
 *
 * Returns dispose(). App calls it from useEffect, so StrictMode's dev double-mount runs
 * start → dispose → start, and dispose must leave no socket or timer behind.
 */
export function startRealtime(deps: RealtimeDeps = {}): () => void {
  current?.dispose();
  marketActions.reset();
  ordersActions.reset();
  transactionsActions.reset();
  tapeActions.reset();
  candleSeries.reset();
  connectionActions.reset();
  metrics.reset();

  const manager = new ConnectionManager(
    new WsClient(deps.url ?? wsUrl(), deps.WebSocketImpl),
    deps.managerOptions,
  );
  // Lesson 05 pipeline. StreamSync sends RESYNC through the manager (requestId included).
  const streamSync = new StreamSync(
    (command) => manager.send(command),
    deps.fetchMarketSnapshot ?? fetchMarketSnapshot,
  );
  // Lesson 06: orders = REST snapshot + ORDER_UPDATED events.
  const orderSync = new OrderSync(deps.fetchOrdersSnapshot ?? fetchOrdersSnapshot);
  // Lesson 12: transaction history = REST pages (cursor) + TRANSACTION_CREATED events.
  const transactionSync = new TransactionSync(deps.fetchTransactionsPage ?? fetchTransactionsPage);
  // Lesson 09: market data is batched; orders and control frames are rare and go straight in.
  const frames = deps.frames ?? browserFrameApi();
  const flushMode = deps.flushMode ?? DEFAULT_FLUSH_MODE;
  connectionActions.patch({ flushMode });
  const batcher = new MarketBatcher(
    (batch) => {
      marketActions.applyBatch(batch);
      // Lesson 10: the tape is a separate store; quotes and books never notify its readers.
      tapeActions.appendTrades(batch.trades);
      metrics.countStateUpdate();
    },
    createSchedule(flushMode, frames),
    { maxTradesPerSymbol: TAPE_LIMIT },
  );
  const count = (result: AddResult) => {
    if (result === 'coalesced') metrics.countCoalesced();
    else if (result === 'trimmed') metrics.countTrimmed();
  };
  const stopFrameCounter = startFrameCounter(frames, metrics.countAnimationFrame);

  const injector = new FaultInjector((event) => {
    if (isOrderStreamEvent(event)) orderSync.handle(event);
    else if (isTransactionStreamEvent(event)) transactionSync.handle(event);
    else streamSync.handle(event);
  });

  let previous: ConnectionState = manager.getSnapshot().state;
  let previousClose = manager.getSnapshot().lastClose;
  const offState = manager.subscribe((snap) => {
    connectionActions.patch({ connection: snap });
    if (snap.lastClose && snap.lastClose !== previousClose) {
      const c = snap.lastClose;
      log('system', `socket closed code=${c.code} clean=${c.wasClean} ${c.reason}`);
    }
    previousClose = snap.lastClose;
    if (snap.state === previous) return;
    previous = snap.state;
    // Server-side subscriptions die with the socket. RESYNCING asks for them again.
    if (snap.state === 'RECONNECTING' || snap.state === 'DISCONNECTED') {
      connectionActions.patch({ subscriptions: [] });
      // Held frames and RESYNC requests died with the socket. lastSeq is kept on purpose.
      streamSync.connectionLost();
      orderSync.connectionLost();
      transactionSync.connectionLost();
    }
    log(
      'system',
      snap.state === 'RECONNECTING' && snap.nextRetryInMs !== null
        ? `RECONNECTING attempt ${snap.attempt}, retry in ${snap.nextRetryInMs} ms`
        : snap.state,
    );
  });

  // Metrics are counted on every frame but PUBLISHED on a clock (see metrics-store.ts).
  const secondTimer = setInterval(() => metrics.rollSecond(), 1000);
  const statsTimer = setInterval(
    () =>
      metrics.publish({
        sync: streamSync.getStats(),
        orders: orderSync.getStats(),
        transactions: transactionSync.getStats(),
        faults: injector.getStats(),
      }),
    STATS_INTERVAL_MS,
  );

  // Network side: count every frame the socket delivered, then hand it to the debug faults.
  const offRaw = manager.onEvent((event: ServerEvent) => {
    metrics.countFrame();
    injector.handle(event);
  });

  const offNotice = streamSync.onNotice((notice) =>
    log(
      notice.kind === 'duplicate' || notice.kind === 'snapshot' ? 'system' : 'error',
      describeNotice(notice),
    ),
  );
  const offOrderNotice = orderSync.onNotice((notice) =>
    log(
      notice.kind === 'duplicate' || notice.kind === 'snapshot' ? 'system' : 'error',
      describeOrderNotice(notice),
    ),
  );
  const offOrders = orderSync.onChange(ordersActions.setOrders);
  const offTransactionNotice = transactionSync.onNotice((notice) =>
    log(
      notice.kind === 'gap' || notice.kind === 'fetch-failed' ? 'error' : 'system',
      describeTransactionNotice(notice),
    ),
  );
  const offTransactions = transactionSync.onChange(transactionsActions.setView);
  const offSnapshot = streamSync.onSnapshot((snapshot) => {
    // The pending batch holds frames OLDER than this snapshot. Write them first: flushed
    // after, they would overwrite the snapshot with stale prices.
    batcher.flushNow();
    marketActions.applySnapshot(snapshot);
    metrics.countStateUpdate();
  });

  // App side: only frames StreamSync let through (in order, no duplicates).
  const offEvent = streamSync.onEvent((event: ServerEvent) => {
    metrics.countProcessed();
    if (event.stream === 'control') connectionActions.patch({ lastControlSeq: event.seq });
    // Exhaustive switch: no casts, the payload type follows from event.type.
    switch (event.type) {
      case 'WELCOME':
        connectionActions.patch({ clientId: event.payload.clientId });
        // Lesson 06: the orders stream flows from now on, so a snapshot fetched now
        // cannot miss a change: anything after it arrives as ORDER_UPDATED.
        orderSync.start();
        // Lesson 12: same reasoning for the newest transactions page.
        transactionSync.start();
        log('in', `#${event.seq} WELCOME ${event.payload.clientId}`);
        break;
      case 'SERVER_TIME':
        // Not logged: 1 frame/s would flood the log.
        connectionActions.patch({ serverTime: event.payload.serverTime });
        break;
      case 'SUBSCRIBED':
      case 'UNSUBSCRIBED':
        connectionActions.patch({ subscriptions: event.payload.subscriptions });
        log(
          'in',
          `#${event.seq} ${event.type} [${event.payload.subscriptions.join(', ')}] (${event.payload.requestId})`,
        );
        break;
      case 'ECHO':
        log('in', `#${event.seq} ECHO "${event.payload.text}" (${event.payload.requestId})`);
        break;
      case 'PRICE_UPDATE':
        count(batcher.add({ kind: 'quote', payload: event.payload }));
        break;
      case 'TRADE_CREATED':
        // Lesson 11: candles need EVERY trade (high, low, volume), so they are fed here,
        // before any coalescing, with the server's timestamp (a replayed trade lands in the
        // second it happened, not the second it arrived). O(1), no store write, no render:
        // the chart's own rAF loop notices the new version and redraws.
        candleSeries.addTrade(
          event.payload.symbol,
          Number(event.payload.price),
          Number(event.payload.quantity),
          Date.parse(event.timestamp),
        );
        count(batcher.add({ kind: 'trade', payload: event.payload }));
        break;
      case 'ORDER_BOOK_UPDATE':
        count(batcher.add({ kind: 'book', payload: event.payload }));
        break;
      case 'SIMULATOR_STATUS':
        connectionActions.patch({ rate: event.payload.rate });
        log(
          'in',
          `#${event.seq} SIMULATOR_STATUS rate=${event.payload.rate}${event.payload.requestId ? ` (${event.payload.requestId})` : ''}`,
        );
        break;
      case 'REPLAY_UNAVAILABLE':
        // Logged by StreamSync's notice; it fetches the REST snapshot itself.
        break;
      case 'ORDER_UPDATED':
        // Never reaches this listener: routed to OrderSync before StreamSync.
        break;
      case 'TRANSACTION_CREATED':
        // Never reaches this listener: routed to TransactionSync before StreamSync.
        break;
      case 'REPLAY_COMPLETE':
        // Logged by StreamSync's notice (it knows whether the reply was current).
        break;
      case 'PONG':
        // Heartbeat: handled by ConnectionManager (RTT). Not logged, every 5 s would flood the log.
        break;
      case 'ERROR':
        log(
          'error',
          `#${event.seq} ERROR ${event.payload.code}${event.payload.requestId ? ` (${event.payload.requestId})` : ''}: ${event.payload.message}`,
        );
        break;
      default:
        assertNever(event);
    }
  });

  const offInvalid = manager.onInvalidFrame((error) => {
    metrics.countInvalid();
    log('error', `rejected server frame: ${error.code}`);
  });

  manager.connect();

  const runtime: Runtime = {
    manager,
    injector,
    batcher,
    frames,
    transactionSync,
    // dispose() clears the retry/heartbeat timers too: a timer left behind would reconnect
    // a socket for a page that no longer shows it.
    dispose: () => {
      clearInterval(secondTimer);
      clearInterval(statsTimer);
      stopFrameCounter();
      batcher.dispose();
      offState();
      offRaw();
      offNotice();
      offOrderNotice();
      offOrders();
      offTransactionNotice();
      offTransactions();
      offSnapshot();
      offEvent();
      offInvalid();
      streamSync.dispose();
      orderSync.dispose();
      transactionSync.dispose();
      injector.dispose();
      manager.dispose();
      connectionActions.patch({ connection: INITIAL_SNAPSHOT, subscriptions: [] });
      if (current === runtime) current = null;
    },
  };
  current = runtime;
  return runtime.dispose;
}

/** Runs a send and logs it; a closed socket throws, and the error goes to the log. */
function logSend(label: string, run: (manager: ConnectionManager) => string | null): void {
  if (!current) return;
  try {
    const requestId = run(current.manager);
    log('out', requestId ? `${label} (${requestId})` : `${label} (sent on resync)`);
  } catch (err) {
    log('system', err instanceof Error ? err.message : String(err));
  }
}

/** The manager gives every outgoing command a fresh requestId so its reply can be matched. */
function send(command: CommandInput): void {
  logSend(`${command.type} ${JSON.stringify(command.payload)}`, (m) => m.send(command));
}

/**
 * Commands for the UI. Plain functions with a stable identity: components can pass them to
 * onClick directly, no useCallback needed.
 */
export const realtime = {
  connect: () => current?.manager.connect(),
  disconnect: () => current?.manager.disconnect(),
  reconnect: () => current?.manager.reconnectNow(),
  simulateNetworkFailure: () => logSend('DEBUG_DROP_CONNECTION', (m) => m.simulateNetworkFailure()),
  freeze: () => {
    if (!current) return;
    current.manager.freeze();
    log('system', 'socket frozen: incoming frames are dropped (simulated half-open)');
  },
  sendEcho: (text: string) => send({ type: 'ECHO', payload: { text } }),
  toggleSubscription: (symbol: MarketSymbol, on: boolean) =>
    logSend(`${on ? 'SUBSCRIBE' : 'UNSUBSCRIBE'} ${symbol}`, (m) => m.setSubscription(symbol, on)),
  setRate: (rate: MarketRate) => send({ type: 'SET_RATE', payload: { rate } }),
  sendBadFrame: (kind: BadFrameKind) => {
    try {
      current?.manager.sendRaw(BAD_FRAMES[kind]);
      log('out', `raw ${BAD_FRAMES[kind]}`);
    } catch (err) {
      log('system', err instanceof Error ? err.message : String(err));
    }
  },
  /**
   * Lesson 14 debug: fire `count` ECHO commands in one go, like a buggy or hostile client.
   * The server's token bucket answers ~40, refuses the rest (one ERROR RATE_LIMITED), and
   * closes the socket with 1008 after 100 refusals in a row. The manager then reconnects.
   */
  spamCommands: (count: number) => {
    if (!current) return;
    let sent = 0;
    try {
      for (; sent < count; sent++)
        current.manager.send({ type: 'ECHO', payload: { text: `spam ${sent}` } });
    } catch {
      // the socket closed under us (the server gave up on us): stop
    }
    log('out', `spam: ${sent} ECHO commands sent in one go`);
  },
  /** Lesson 09: switch flush mode live, to compare store writes and renders per second. */
  setFlushMode: (mode: FlushMode) => {
    if (!current) return;
    current.batcher.setSchedule(createSchedule(mode, current.frames));
    connectionActions.patch({ flushMode: mode });
    log('system', `flush mode: ${mode}`);
  },
  /** Lesson 12: infinite scroll asks for the next older page (no-op if one is in flight). */
  loadMoreTransactions: () => current?.transactionSync.loadMore(),
  retryTransactions: () => current?.transactionSync.retry(),
  /** Lesson 12 debug: cursor vs offset pagination. The list restarts from the newest page. */
  setTransactionsMode: (mode: PaginationMode) => {
    if (!current) return;
    current.transactionSync.setMode(mode);
    log('system', `transactions pagination: ${mode}`);
  },
  toggleFault: (kind: keyof FaultToggles) => {
    if (!current) return;
    const injector = current.injector;
    const on =
      kind === 'drop'
        ? injector.getSettings().dropRate === 0
        : injector.getSettings().delayRate === 0;
    if (kind === 'drop') injector.configure(on ? DROP_FAULT : { dropRate: NO_FAULTS.dropRate });
    else
      injector.configure(
        on ? DELAY_FAULT : { delayRate: NO_FAULTS.delayRate, delayMaxMs: NO_FAULTS.delayMaxMs },
      );
    const faults = useConnectionStore.getState().faults;
    connectionActions.patch({ faults: { ...faults, [kind]: on } });
    log('system', `${kind === 'drop' ? 'Drop' : 'Delay'} Messages ${on ? 'ON' : 'OFF'}`);
  },
};
