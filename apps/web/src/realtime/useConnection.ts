import { useCallback, useEffect, useRef, useState } from 'react';
import {
  assertNever,
  type ClientCommand,
  type MarketRate,
  type MarketSymbol,
  type OrderBookUpdate,
  type PriceUpdate,
  type ServerEvent,
  type TradeCreated,
} from '@fintech/shared';
import { WsClient, type CloseInfo, type ConnectionStatus } from './ws-client';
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

/** Command without requestId: the hook fills it in. */
type CommandInput = ClientCommand extends infer C
  ? C extends ClientCommand
    ? Omit<C, 'requestId'>
    : never
  : never;

/**
 * Bridges WsClient (plain TS) to React.
 *
 * Still useState per message, ON PURPOSE. At 1 or 10 msg/s it is fine; at 500-1000 msg/s
 * (Lesson 03 rate selector) you can watch it struggle. That pain is the motivation for
 * Lesson 07 (external store) and Lesson 09 (batching / coalescing).
 */
export function useConnection() {
  const clientRef = useRef<WsClient | null>(null);
  const nextLogId = useRef(0);
  const nextRequestId = useRef(0);
  const [status, setStatus] = useState<ConnectionStatus>('idle');
  const [lastClose, setLastClose] = useState<CloseInfo | null>(null);
  const [clientId, setClientId] = useState<string | null>(null);
  const [serverTime, setServerTime] = useState<string | null>(null);
  const [received, setReceived] = useState(0);
  const [invalid, setInvalid] = useState(0);
  const [lastSeq, setLastSeq] = useState<number | null>(null);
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
    const client = new WsClient(wsUrl());
    clientRef.current = client;

    const offStatus = client.onStatus((next, close) => {
      setStatus(next);
      setLastClose(close);
      if (next === 'closed') setSubscriptions([]); // server-side subscriptions died with the socket
      if (next === 'closed' && close) {
        append('system', `closed code=${close.code} clean=${close.wasClean} ${close.reason}`);
      } else {
        append('system', next);
      }
    });

    const rateMeter = setInterval(() => {
      setMsgPerSec(framesThisSecond.current);
      framesThisSecond.current = 0;
    }, 1000);

    const offEvent = client.onEvent((event: ServerEvent) => {
      framesThisSecond.current += 1;
      setReceived((n) => n + 1);
      setLastSeq(event.seq);
      // Exhaustive switch: no casts, the payload type follows from event.type.
      switch (event.type) {
        case 'WELCOME':
          setClientId(event.payload.clientId);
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

    const offInvalid = client.onInvalidFrame((error) => {
      setInvalid((n) => n + 1);
      append('error', `rejected server frame: ${error.code}`);
    });

    client.connect();

    // Cleanup runs on unmount AND in StrictMode's dev double-mount.
    return () => {
      clearInterval(rateMeter);
      offStatus();
      offEvent();
      offInvalid();
      client.close(1000, 'component unmounted');
      clientRef.current = null;
    };
  }, [append]);

  /** Every outgoing command gets a fresh requestId so its reply can be matched. */
  const send = useCallback(
    (command: CommandInput) => {
      const requestId = `req-${++nextRequestId.current}`;
      try {
        clientRef.current?.send({ ...command, requestId } as ClientCommand);
        append('out', `${command.type} ${JSON.stringify(command.payload)} (${requestId})`);
      } catch (err) {
        append('system', err instanceof Error ? err.message : String(err));
      }
    },
    [append],
  );

  const connect = useCallback(() => clientRef.current?.connect(), []);
  const disconnect = useCallback(
    () => clientRef.current?.close(1000, 'user clicked disconnect'),
    [],
  );
  const sendEcho = useCallback((text: string) => send({ type: 'ECHO', payload: { text } }), [send]);
  const toggleSubscription = useCallback(
    (symbol: MarketSymbol, on: boolean) =>
      send({ type: on ? 'SUBSCRIBE' : 'UNSUBSCRIBE', payload: { symbols: [symbol] } }),
    [send],
  );
  const setRate = useCallback(
    (next: MarketRate) => send({ type: 'SET_RATE', payload: { rate: next } }),
    [send],
  );
  const sendBadFrame = useCallback(
    (kind: BadFrameKind) => {
      try {
        clientRef.current?.sendRaw(BAD_FRAMES[kind]);
        append('out', `raw ${BAD_FRAMES[kind]}`);
      } catch (err) {
        append('system', err instanceof Error ? err.message : String(err));
      }
    },
    [append],
  );

  return {
    status,
    lastClose,
    clientId,
    serverTime,
    received,
    invalid,
    lastSeq,
    subscriptions,
    market,
    rate,
    msgPerSec,
    log,
    connect,
    disconnect,
    sendEcho,
    toggleSubscription,
    setRate,
    sendBadFrame,
  };
}
