import { z } from 'zod';
import {
  DecimalStringSchema,
  IsoTimestampSchema,
  MarketRateSchema,
  MarketSymbolSchema,
  TradeSideSchema,
} from './primitives.js';
import { OrderSchema } from './order.js';
import {
  ControlStreamSchema,
  MarketStreamSchema,
  OrdersStreamSchema,
  TransactionsStreamSchema,
} from './streams.js';
import { TransactionSchema } from './transaction.js';

/**
 * The ONE Socket.IO event name that carries server → client events:
 *   socket.emit('event', { type, stream, seq, timestamp, payload })
 * One name instead of one per type, so the client has a single entry point that validates
 * (parseServerEvent) and orders (seq) every frame, exactly like before the migration.
 */
export const SERVER_EVENT = 'event';

/** HTTP path of the Socket.IO endpoint (same URL the native WebSocket used). */
export const SOCKET_PATH = '/ws';

/**
 * Server → client events (pushed, nobody asked for them). Every frame has the same envelope:
 *
 *   { type, stream, seq, timestamp, payload }
 *
 * - type:      discriminant. After `switch (event.type)` TypeScript knows the payload shape.
 * - stream:    Lesson 05. Which sequence this frame belongs to (see streams.ts). Fixed per type:
 *              market data is always on "market:<SYMBOL>", orders on "orders" (Lesson 06),
 *              everything else on "control".
 * - seq:       starts at 1, +1 per frame IN ITS STREAM. A jump means frames were lost (gap).
 * - timestamp: when the server created the event (ISO-8601 UTC).
 *
 * Payload objects use z.object (unknown keys are stripped, not rejected): a newer server may
 * add a field and older clients keep working. That is forward compatibility.
 */
function serverEvent<const T extends string, S extends z.ZodType, P extends z.ZodType>(
  type: T,
  stream: S,
  payload: P,
) {
  return z.object({
    type: z.literal(type),
    stream,
    seq: z.number().int().positive(),
    timestamp: IsoTimestampSchema,
    payload,
  });
}

/** Per-connection reply / status frame. Not replayable. */
const controlEvent = <const T extends string, P extends z.ZodType>(type: T, payload: P) =>
  serverEvent(type, ControlStreamSchema, payload);

/** Market data: global seq per symbol, kept in the server's replay buffer. */
const marketEvent = <const T extends string, P extends z.ZodType>(type: T, payload: P) =>
  serverEvent(type, MarketStreamSchema, payload);

/** Lesson 06: order changes. seq = OrderEvent.seq from Postgres. */
const ordersEvent = <const T extends string, P extends z.ZodType>(type: T, payload: P) =>
  serverEvent(type, OrdersStreamSchema, payload);

/** Lesson 12: new transactions (fills). seq = transactions.seq from Postgres. */
const transactionsEvent = <const T extends string, P extends z.ZodType>(type: T, payload: P) =>
  serverEvent(type, TransactionsStreamSchema, payload);

/**
 * No INVALID_JSON any more: Socket.IO decodes the JSON itself, and a frame it cannot decode
 * closes the connection before our code runs.
 */
export const ErrorCodeSchema = z.enum([
  'INVALID_MESSAGE',
  'UNSUPPORTED_TYPE',
  /** Lesson 14: too many commands. Keep going and the server disconnects the client. */
  'RATE_LIMITED',
]);

/** Also the result type of a failed parse, so a parse failure maps 1:1 onto an error ack. */
export const ProtocolErrorSchema = z.object({
  code: ErrorCodeSchema,
  message: z.string(),
});

/** One price level: total quantity resting at that price. */
const OrderBookLevelSchema = z.object({
  price: DecimalStringSchema,
  quantity: DecimalStringSchema,
});

export const PriceUpdatePayloadSchema = z.object({
  symbol: MarketSymbolSchema,
  price: DecimalStringSchema,
  bid: DecimalStringSchema,
  ask: DecimalStringSchema,
});

export const OrderBookPayloadSchema = z.object({
  symbol: MarketSymbolSchema,
  /**
   * Full top-of-book SNAPSHOT (not a diff): bids best (highest) first, asks best (lowest)
   * first. A snapshot is idempotent, so a lost frame heals on the next one.
   */
  bids: z.array(OrderBookLevelSchema),
  asks: z.array(OrderBookLevelSchema),
});

/** A seq value that may be 0: "nothing published on this stream yet". */
export const SeqCursorSchema = z.number().int().nonnegative();

export const ServerEventSchema = z.discriminatedUnion('type', [
  controlEvent(
    'WELCOME',
    z.object({
      clientId: z.string(),
      serverTime: IsoTimestampSchema,
      /**
       * Lesson 05: id of this server process. Market seq restarts at 1 when the server
       * restarts, so seq values from two epochs must never be compared.
       */
      epoch: z.string().min(1),
    }),
  ),
  controlEvent('SERVER_TIME', z.object({ serverTime: IsoTimestampSchema })),
  marketEvent('PRICE_UPDATE', PriceUpdatePayloadSchema),
  marketEvent(
    'TRADE_CREATED',
    z.object({
      tradeId: z.string(),
      symbol: MarketSymbolSchema,
      price: DecimalStringSchema,
      quantity: DecimalStringSchema,
      side: TradeSideSchema,
    }),
  ),
  marketEvent('ORDER_BOOK_UPDATE', OrderBookPayloadSchema),
  /**
   * Lesson 06: an order changed. The payload is the WHOLE order after the change, so
   * applying it is "replace the row by id": idempotent.
   */
  ordersEvent('ORDER_UPDATED', OrderSchema),
  /**
   * Lesson 12: a fill happened. Immutable and identified by id: receiving it twice (live +
   * inside a REST page) must show it once. The client dedupes by id.
   */
  transactionsEvent('TRANSACTION_CREATED', TransactionSchema),
  controlEvent(
    'SIMULATOR_STATUS',
    z.object({
      /** Market events the simulator generates per second, all symbols together. */
      rate: MarketRateSchema,
    }),
  ),
  /**
   * Only for frames that cannot be answered through an ack: an unknown event name or a
   * command sent without an ack callback. Every other error travels in the command's ack.
   */
  controlEvent('ERROR', ProtocolErrorSchema),
]);

/** Types are inferred from the schemas: one source of truth, so type and validator cannot drift. */
export type ServerEvent = z.infer<typeof ServerEventSchema>;
export type ServerEventType = ServerEvent['type'];
export type ServerEventOf<T extends ServerEventType> = Extract<ServerEvent, { type: T }>;
export type ServerEventPayload<T extends ServerEventType> = ServerEventOf<T>['payload'];

export type ErrorCode = z.infer<typeof ErrorCodeSchema>;
export type ProtocolError = z.infer<typeof ProtocolErrorSchema>;
export type PriceUpdate = ServerEventPayload<'PRICE_UPDATE'>;
export type TradeCreated = ServerEventPayload<'TRADE_CREATED'>;
export type OrderBookUpdate = ServerEventPayload<'ORDER_BOOK_UPDATE'>;
export type OrderBookLevel = z.infer<typeof OrderBookLevelSchema>;
export type SimulatorStatus = ServerEventPayload<'SIMULATOR_STATUS'>;

/** Lesson 05: the events that carry a market stream seq (replayable). */
export type MarketStreamEvent = Extract<ServerEvent, { stream: `market:${string}` }>;
/** Lesson 06: order changes, seq from Postgres. */
export type OrderStreamEvent = Extract<ServerEvent, { stream: 'orders' }>;
/** Lesson 12: new transactions, seq from Postgres. */
export type TransactionStreamEvent = Extract<ServerEvent, { stream: 'transactions' }>;
/** Everything else: per-connection seq on the "control" stream. */
export type ControlEvent = Exclude<
  ServerEvent,
  MarketStreamEvent | OrderStreamEvent | TransactionStreamEvent
>;
export type ControlEventType = ControlEvent['type'];

export function isMarketStreamEvent(event: ServerEvent): event is MarketStreamEvent {
  return event.stream.startsWith('market:');
}

export function isOrderStreamEvent(event: ServerEvent): event is OrderStreamEvent {
  return event.stream === 'orders';
}

export function isTransactionStreamEvent(event: ServerEvent): event is TransactionStreamEvent {
  return event.stream === 'transactions';
}

export const SERVER_EVENT_TYPES: readonly ServerEventType[] = ServerEventSchema.options.map(
  (option) => option.shape.type.value,
);
