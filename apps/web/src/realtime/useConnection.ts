import { useCallback, useEffect, useRef, useState } from 'react';
import {
  assertNever,
  isOrderStreamEvent,
  type MarketRate,
  type MarketSymbol,
  type Order,
  type OrderBookUpdate,
  type PriceUpdate,
  type ServerEvent,
  type TradeCreated,
} from '@fintech/shared';
import {
  ConnectionManager,
  INITIAL_SNAPSHOT,
  type CommandInput,
  type ConnectionSnapshot,
  type ConnectionState,
} from './connection-manager';
import {
  DELAY_FAULT,
  DROP_FAULT,
  FaultInjector,
  NO_FAULTS,
  type FaultStats,
} from './fault-injector';
import { fetchMarketSnapshot } from '../api/market';
import { fetchOrdersSnapshot } from '../api/orders';
import { OrderSync, type OrderNotice, type OrderSyncStats } from './order-sync';
import { StreamSync, type SyncNotice, type SyncStats } from './stream-sync';
import { WsClient } from './ws-client';
import { wsUrl } from './ws-url';

export interface LogEntry {
  id: number;
  direction: 'in' | 'out' | 'system' | 'error';
  text: string;
  at: string;
}

export interface MarketRow {
  quote?: PriceUpdate;
  lastTrade?: TradeCreated;
  book?: OrderBookUpdate;
}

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

const MAX_LOG = 20;
/** Sync/fault counters are copied into React state this often, not once per frame. */
const STATS_INTERVAL_MS = 250;

/** Debug controls of Lesson 05. */
export interface FaultToggles {
  drop: boolean;
  delay: boolean;
}

function describeNotice(n: SyncNotice): string {
  switch (n.kind) {
    case 'gap':
      return `market:${n.symbol} Expected ${n.expected}, Received ${n.received}, GAP DETECTED → RESYNC from ${n.expected}${n.requestId ? ` (${n.requestId})` : ''}`;
    case 'duplicate':
      return `market:${n.symbol} seq ${n.received} already applied (expected ${n.expected}): duplicate ignored`;
    case 'replayed':
      return `market:${n.symbol} REPLAYED ${n.fromSeq}..${n.toSeq}: stream LIVE again`;
    case 'replay-unavailable':
      return `market:${n.symbol} REPLAY_UNAVAILABLE (buffer holds ${n.oldestSeq}..${n.lastSeq}) → GET /api/market/snapshot`;
    case 'snapshot':
      return `market:${n.symbol} REST snapshot (${n.reason}) at seq ${n.seq}: dropped ${n.dropped} held frames ≤ ${n.seq}, applied ${n.applied} → LIVE`;
    case 'snapshot-failed':
      return `market:${n.symbol} snapshot request failed (${n.error}), retry in ${n.retryInMs} ms`;
    case 'snapshot-ignored':
      return `market:${n.symbol} snapshot from another server epoch ignored`;
    case 'epoch-changed':
      return 'server epoch changed (restart): every stream seq reset';
    case 'pending-overflow':
      return `market:${n.symbol} too many held frames, dropped them (recovery continues)`;
    default:
      return assertNever(n);
  }
}

function describeOrderNotice(n: OrderNotice): string {
  switch (n.kind) {
    case 'snapshot':
      return `orders REST snapshot at seq ${n.seq} (${n.orders} orders): dropped ${n.dropped} buffered events ≤ ${n.seq}, applied ${n.applied} → LIVE`;
    case 'gap':
      return `orders Expected ${n.expected}, Received ${n.received}, GAP DETECTED → new REST snapshot`;
    case 'duplicate':
      return `orders seq ${n.seq} already applied: duplicate ignored`;
    case 'snapshot-failed':
      return `orders snapshot request failed (${n.error}), retry in ${n.retryInMs} ms`;
    default:
      return assertNever(n);
  }
}

/**
 * Bridges WsClient (plain TS) to React.
 *
 *   WsClient → ConnectionManager → FaultInjector (debug) ─┬─ StreamSync (market, Lesson 05/06) → this hook
 *                                                         └─ OrderSync (orders, Lesson 06) ─────→ this hook
 *   REST snapshots (Lesson 06) are fetched by StreamSync / OrderSync themselves.
 *
 * Still useState per message, ON PURPOSE. At 1 or 10 msg/s it is fine; at 500-1000 msg/s
 * (Lesson 03 rate selector) you can watch it struggle. That pain is the motivation for
 * Lesson 07 (external store) and Lesson 09 (batching / coalescing).
 */
export function useConnection() {
  const managerRef = useRef<ConnectionManager | null>(null);
  const nextLogId = useRef(0);
  const [connection, setConnection] = useState<ConnectionSnapshot>(INITIAL_SNAPSHOT);
  const [clientId, setClientId] = useState<string | null>(null);
  const [serverTime, setServerTime] = useState<string | null>(null);
  const [received, setReceived] = useState(0);
  const [invalid, setInvalid] = useState(0);
  /** Last seq of the per-connection "control" stream. Market streams are in `sync`. */
  const [lastControlSeq, setLastControlSeq] = useState<number | null>(null);
  const [sync, setSync] = useState<SyncStats | null>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const [orderStats, setOrderStats] = useState<OrderSyncStats | null>(null);
  const [faultStats, setFaultStats] = useState<FaultStats>({ dropped: 0, delayed: 0 });
  const [faults, setFaults] = useState<FaultToggles>({ drop: false, delay: false });
  const faultsRef = useRef<FaultInjector | null>(null);
  const [subscriptions, setSubscriptions] = useState<MarketSymbol[]>([]);
  const [market, setMarket] = useState<Partial<Record<MarketSymbol, MarketRow>>>({});
  const [log, setLog] = useState<LogEntry[]>([]);
  const [rate, setRateState] = useState<MarketRate | null>(null);
  /** Network frequency, measured: frames counted in a ref, published once per second. */
  const [msgPerSec, setMsgPerSec] = useState(0);
  const framesThisSecond = useRef(0);

  const append = useCallback((direction: LogEntry['direction'], text: string) => {
    const entry = { id: nextLogId.current++, direction, text, at: new Date().toLocaleTimeString() };
    setLog((prev) => [entry, ...prev].slice(0, MAX_LOG));
  }, []);

  useEffect(() => {
    const manager = new ConnectionManager(new WsClient(wsUrl()));
    managerRef.current = manager;
    // Lesson 05 pipeline. StreamSync sends RESYNC through the manager (requestId included).
    const streamSync = new StreamSync((command) => manager.send(command), fetchMarketSnapshot);
    // Lesson 06: orders = REST snapshot + ORDER_UPDATED events.
    const orderSync = new OrderSync(fetchOrdersSnapshot);
    const injector = new FaultInjector((event) => {
      if (isOrderStreamEvent(event)) orderSync.handle(event);
      else streamSync.handle(event);
    });
    faultsRef.current = injector;

    let previous: ConnectionState = manager.getSnapshot().state;
    let previousClose = manager.getSnapshot().lastClose;
    const offState = manager.subscribe((snap) => {
      setConnection(snap);
      if (snap.lastClose && snap.lastClose !== previousClose) {
        const c = snap.lastClose;
        append('system', `socket closed code=${c.code} clean=${c.wasClean} ${c.reason}`);
      }
      previousClose = snap.lastClose;
      if (snap.state === previous) return;
      previous = snap.state;
      // Server-side subscriptions die with the socket. RESYNCING asks for them again.
      if (snap.state === 'RECONNECTING' || snap.state === 'DISCONNECTED') {
        setSubscriptions([]);
        // Held frames and RESYNC requests died with the socket. lastSeq is kept on purpose.
        streamSync.connectionLost();
        orderSync.connectionLost();
      }
      append(
        'system',
        snap.state === 'RECONNECTING' && snap.nextRetryInMs !== null
          ? `RECONNECTING attempt ${snap.attempt}, retry in ${snap.nextRetryInMs} ms`
          : snap.state,
      );
    });

    const rateMeter = setInterval(() => {
      setMsgPerSec(framesThisSecond.current);
      framesThisSecond.current = 0;
    }, 1000);
    const statsTimer = setInterval(() => {
      setSync(streamSync.getStats());
      setOrderStats(orderSync.getStats());
      setFaultStats(injector.getStats());
    }, STATS_INTERVAL_MS);

    // Network side: count every frame the socket delivered, then hand it to the debug faults.
    const offRaw = manager.onEvent((event: ServerEvent) => {
      framesThisSecond.current += 1;
      setReceived((n) => n + 1);
      injector.handle(event);
    });

    const offNotice = streamSync.onNotice((notice) =>
      append(
        notice.kind === 'duplicate' || notice.kind === 'snapshot' ? 'system' : 'error',
        describeNotice(notice),
      ),
    );
    const offOrderNotice = orderSync.onNotice((notice) =>
      append(
        notice.kind === 'duplicate' || notice.kind === 'snapshot' ? 'system' : 'error',
        describeOrderNotice(notice),
      ),
    );
    const offOrders = orderSync.onChange(setOrders);
    // Lesson 06: a REST snapshot REPLACES the symbol's quote and book (no merge).
    const offSnapshot = streamSync.onSnapshot(({ symbol, quote, book }) =>
      setMarket((prev) => ({
        ...prev,
        [symbol]: {
          ...prev[symbol],
          ...(quote ? { quote } : {}),
          ...(book ? { book } : {}),
        },
      })),
    );

    // App side: only frames StreamSync let through (in order, no duplicates).
    const offEvent = streamSync.onEvent((event: ServerEvent) => {
      if (event.stream === 'control') setLastControlSeq(event.seq);
      // Exhaustive switch: no casts, the payload type follows from event.type.
      switch (event.type) {
        case 'WELCOME':
          setClientId(event.payload.clientId);
          // Lesson 06: the orders stream flows from now on, so a snapshot fetched now
          // cannot miss a change: anything after it arrives as ORDER_UPDATED.
          orderSync.start();
          append('in', `#${event.seq} WELCOME ${event.payload.clientId}`);
          break;
        case 'SERVER_TIME':
          // Not logged: 1 frame/s would flood the log.
          setServerTime(event.payload.serverTime);
          break;
        case 'SUBSCRIBED':
        case 'UNSUBSCRIBED':
          setSubscriptions(event.payload.subscriptions);
          append(
            'in',
            `#${event.seq} ${event.type} [${event.payload.subscriptions.join(', ')}] (${event.payload.requestId})`,
          );
          break;
        case 'ECHO':
          append('in', `#${event.seq} ECHO "${event.payload.text}" (${event.payload.requestId})`);
          break;
        case 'PRICE_UPDATE': {
          const quote = event.payload;
          setMarket((prev) => ({ ...prev, [quote.symbol]: { ...prev[quote.symbol], quote } }));
          break;
        }
        case 'TRADE_CREATED': {
          const trade = event.payload;
          setMarket((prev) => ({
            ...prev,
            [trade.symbol]: { ...prev[trade.symbol], lastTrade: trade },
          }));
          break;
        }
        case 'ORDER_BOOK_UPDATE': {
          const book = event.payload;
          setMarket((prev) => ({ ...prev, [book.symbol]: { ...prev[book.symbol], book } }));
          break;
        }
        case 'SIMULATOR_STATUS':
          setRateState(event.payload.rate);
          append(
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
        case 'REPLAY_COMPLETE':
          // Logged by StreamSync's notice (it knows whether the reply was current).
          break;
        case 'PONG':
          // Heartbeat: handled by ConnectionManager (RTT). Not logged, every 5 s would flood the log.
          break;
        case 'ERROR':
          append(
            'error',
            `#${event.seq} ERROR ${event.payload.code}${event.payload.requestId ? ` (${event.payload.requestId})` : ''}: ${event.payload.message}`,
          );
          break;
        default:
          assertNever(event);
      }
    });

    const offInvalid = manager.onInvalidFrame((error) => {
      setInvalid((n) => n + 1);
      append('error', `rejected server frame: ${error.code}`);
    });

    manager.connect();

    // Cleanup runs on unmount AND in StrictMode's dev double-mount.
    // dispose() clears the retry/heartbeat timers too: a timer left behind would reconnect
    // a socket for a component that no longer exists.
    return () => {
      clearInterval(rateMeter);
      clearInterval(statsTimer);
      offState();
      offRaw();
      offNotice();
      offOrderNotice();
      offOrders();
      offSnapshot();
      offEvent();
      streamSync.dispose();
      orderSync.dispose();
      injector.dispose();
      faultsRef.current = null;
      offInvalid();
      manager.dispose();
      managerRef.current = null;
    };
  }, [append]);

  /** Runs a send and logs it; a closed socket throws, and the error goes to the log. */
  const logSend = useCallback(
    (label: string, run: (manager: ConnectionManager) => string | null) => {
      const manager = managerRef.current;
      if (!manager) return;
      try {
        const requestId = run(manager);
        append('out', requestId ? `${label} (${requestId})` : `${label} (sent on resync)`);
      } catch (err) {
        append('system', err instanceof Error ? err.message : String(err));
      }
    },
    [append],
  );

  /** The manager gives every outgoing command a fresh requestId so its reply can be matched. */
  const send = useCallback(
    (command: CommandInput) =>
      logSend(`${command.type} ${JSON.stringify(command.payload)}`, (m) => m.send(command)),
    [logSend],
  );

  const connect = useCallback(() => managerRef.current?.connect(), []);
  const disconnect = useCallback(() => managerRef.current?.disconnect(), []);
  const reconnect = useCallback(() => managerRef.current?.reconnectNow(), []);
  const simulateNetworkFailure = useCallback(
    () => logSend('DEBUG_DROP_CONNECTION', (m) => m.simulateNetworkFailure()),
    [logSend],
  );
  const freeze = useCallback(() => {
    managerRef.current?.freeze();
    append('system', 'socket frozen: incoming frames are dropped (simulated half-open)');
  }, [append]);
  const toggleFault = useCallback(
    (kind: keyof FaultToggles) => {
      const injector = faultsRef.current;
      if (!injector) return;
      const on =
        kind === 'drop'
          ? injector.getSettings().dropRate === 0
          : injector.getSettings().delayRate === 0;
      if (kind === 'drop') injector.configure(on ? DROP_FAULT : { dropRate: NO_FAULTS.dropRate });
      else
        injector.configure(
          on ? DELAY_FAULT : { delayRate: NO_FAULTS.delayRate, delayMaxMs: NO_FAULTS.delayMaxMs },
        );
      setFaults((prev) => ({ ...prev, [kind]: on }));
      append('system', `${kind === 'drop' ? 'Drop' : 'Delay'} Messages ${on ? 'ON' : 'OFF'}`);
    },
    [append],
  );
  const sendEcho = useCallback((text: string) => send({ type: 'ECHO', payload: { text } }), [send]);
  const toggleSubscription = useCallback(
    (symbol: MarketSymbol, on: boolean) =>
      logSend(`${on ? 'SUBSCRIBE' : 'UNSUBSCRIBE'} ${symbol}`, (m) =>
        m.setSubscription(symbol, on),
      ),
    [logSend],
  );
  const setRate = useCallback(
    (next: MarketRate) => send({ type: 'SET_RATE', payload: { rate: next } }),
    [send],
  );
  const sendBadFrame = useCallback(
    (kind: BadFrameKind) => {
      try {
        managerRef.current?.sendRaw(BAD_FRAMES[kind]);
        append('out', `raw ${BAD_FRAMES[kind]}`);
      } catch (err) {
        append('system', err instanceof Error ? err.message : String(err));
      }
    },
    [append],
  );

  return {
    connection,
    clientId,
    serverTime,
    received,
    invalid,
    lastControlSeq,
    sync,
    orders,
    orderStats,
    faults,
    faultStats,
    subscriptions,
    market,
    rate,
    msgPerSec,
    log,
    connect,
    disconnect,
    reconnect,
    simulateNetworkFailure,
    freeze,
    sendEcho,
    toggleSubscription,
    setRate,
    sendBadFrame,
    toggleFault,
  };
}
