import { z } from 'zod';
import {
  DecimalStringSchema,
  IsoTimestampSchema,
  MarketRateSchema,
  MarketSymbolSchema,
  RequestIdSchema,
  TradeSideSchema,
} from './primitives.js';
import { ControlStreamSchema, MarketStreamSchema } from './streams.js';

/**
 * Server → client events. Every frame has the same envelope:
 *
 *   { type, stream, seq, timestamp, payload }
 *
 * - type:      discriminant. After `switch (event.type)` TypeScript knows the payload shape.
 * - stream:    Lesson 05. Which sequence this frame belongs to (see streams.ts). Fixed per type:
 *              market data is always on "market:<SYMBOL>", everything else on "control".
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

export const ErrorCodeSchema = z.enum(['INVALID_JSON', 'INVALID_MESSAGE', 'UNSUPPORTED_TYPE']);

/** Also the result type of a failed parse, so a parse failure maps 1:1 onto an ERROR event. */
export const ProtocolErrorSchema = z.object({
  code: ErrorCodeSchema,
  message: z.string(),
  /** Present when the bad frame carried a readable requestId. */
  requestId: RequestIdSchema.optional(),
});

const subscriptionsPayload = z.object({
  requestId: RequestIdSchema,
  /** The full set of symbols this connection is subscribed to AFTER the command. */
  subscriptions: z.array(MarketSymbolSchema),
});

/** One price level: total quantity resting at that price. */
const OrderBookLevelSchema = z.object({
  price: DecimalStringSchema,
  quantity: DecimalStringSchema,
});

const PriceUpdatePayloadSchema = z.object({
  symbol: MarketSymbolSchema,
  price: DecimalStringSchema,
  bid: DecimalStringSchema,
  ask: DecimalStringSchema,
});

const OrderBookPayloadSchema = z.object({
  symbol: MarketSymbolSchema,
  /**
   * Full top-of-book SNAPSHOT (not a diff): bids best (highest) first, asks best (lowest)
   * first. A snapshot is idempotent, so a lost frame heals on the next one.
   */
  bids: z.array(OrderBookLevelSchema),
  asks: z.array(OrderBookLevelSchema),
});

/** A seq value that may be 0: "nothing published on this stream yet". */
const SeqCursorSchema = z.number().int().nonnegative();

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
  controlEvent('SUBSCRIBED', subscriptionsPayload),
  controlEvent('UNSUBSCRIBED', subscriptionsPayload),
  controlEvent('ECHO', z.object({ requestId: RequestIdSchema, text: z.string() })),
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
   * Lesson 05: reply to RESYNC when the missed frames are still in the buffer. The server
   * has just re-sent every frame from fromSeq to toSeq (same seq, same bytes) on this socket.
   * toSeq = fromSeq - 1 means there was nothing to re-send.
   */
  controlEvent(
    'REPLAY_COMPLETE',
    z.object({
      requestId: RequestIdSchema,
      symbol: MarketSymbolSchema,
      fromSeq: z.number().int().positive(),
      toSeq: SeqCursorSchema,
    }),
  ),
  /**
   * Lesson 05: reply to RESYNC when the missed frames are gone from the buffer (or the
   * client's seq is from another epoch). The latest state of the stream, valid up to `seq`:
   * the client throws its view away, applies this, and continues from seq + 1.
   * Trades are a history, not a state: the trades in between are lost (Lesson 12 = REST).
   */
  controlEvent(
    'MARKET_SNAPSHOT',
    z.object({
      requestId: RequestIdSchema,
      symbol: MarketSymbolSchema,
      seq: SeqCursorSchema,
      quote: PriceUpdatePayloadSchema.nullable(),
      book: OrderBookPayloadSchema.nullable(),
    }),
  ),
  controlEvent(
    'SIMULATOR_STATUS',
    z.object({
      /** Market events the simulator generates per second, all symbols together. */
      rate: MarketRateSchema,
      /** Only in the copy sent to the client whose SET_RATE caused this change. */
      requestId: RequestIdSchema.optional(),
    }),
  ),
  controlEvent('ERROR', ProtocolErrorSchema),
  /** Lesson 04: reply to PING. The client measures round-trip time from it. */
  controlEvent('PONG', z.object({ requestId: RequestIdSchema })),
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
export type MarketSnapshot = ServerEventPayload<'MARKET_SNAPSHOT'>;

/** Lesson 05: the events that carry a market stream seq (replayable). */
export type MarketStreamEvent = Extract<ServerEvent, { stream: `market:${string}` }>;
/** Everything else: per-connection seq on the "control" stream. */
export type ControlEvent = Exclude<ServerEvent, MarketStreamEvent>;
export type ControlEventType = ControlEvent['type'];

export function isMarketStreamEvent(event: ServerEvent): event is MarketStreamEvent {
  return event.stream !== 'control';
}

export const SERVER_EVENT_TYPES: readonly ServerEventType[] = ServerEventSchema.options.map(
  (option) => option.shape.type.value,
);
