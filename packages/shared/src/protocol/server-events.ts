import { z } from 'zod';
import {
  DecimalStringSchema,
  IsoTimestampSchema,
  MarketRateSchema,
  MarketSymbolSchema,
  RequestIdSchema,
  TradeSideSchema,
} from './primitives.js';

/**
 * Server → client events. Every frame has the same envelope:
 *
 *   { type, seq, timestamp, payload }
 *
 * - type:      discriminant. After `switch (event.type)` TypeScript knows the payload shape.
 * - seq:       per-connection, starts at 1, +1 per frame. Lesson 05 uses it to detect gaps.
 * - timestamp: when the server created the event (ISO-8601 UTC).
 *
 * Payload objects use z.object (unknown keys are stripped, not rejected): a newer server may
 * add a field and older clients keep working. That is forward compatibility.
 */
function serverEvent<const T extends string, P extends z.ZodType>(type: T, payload: P) {
  return z.object({
    type: z.literal(type),
    seq: z.number().int().positive(),
    timestamp: IsoTimestampSchema,
    payload,
  });
}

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

export const ServerEventSchema = z.discriminatedUnion('type', [
  serverEvent('WELCOME', z.object({ clientId: z.string(), serverTime: IsoTimestampSchema })),
  serverEvent('SERVER_TIME', z.object({ serverTime: IsoTimestampSchema })),
  serverEvent('SUBSCRIBED', subscriptionsPayload),
  serverEvent('UNSUBSCRIBED', subscriptionsPayload),
  serverEvent('ECHO', z.object({ requestId: RequestIdSchema, text: z.string() })),
  serverEvent(
    'PRICE_UPDATE',
    z.object({
      symbol: MarketSymbolSchema,
      price: DecimalStringSchema,
      bid: DecimalStringSchema,
      ask: DecimalStringSchema,
    }),
  ),
  serverEvent(
    'TRADE_CREATED',
    z.object({
      tradeId: z.string(),
      symbol: MarketSymbolSchema,
      price: DecimalStringSchema,
      quantity: DecimalStringSchema,
      side: TradeSideSchema,
    }),
  ),
  serverEvent(
    'ORDER_BOOK_UPDATE',
    z.object({
      symbol: MarketSymbolSchema,
      /**
       * Full top-of-book SNAPSHOT (not a diff): bids best (highest) first, asks best (lowest)
       * first. A snapshot is idempotent, so a lost frame heals on the next one.
       */
      bids: z.array(OrderBookLevelSchema),
      asks: z.array(OrderBookLevelSchema),
    }),
  ),
  serverEvent(
    'SIMULATOR_STATUS',
    z.object({
      /** Market events the simulator generates per second, all symbols together. */
      rate: MarketRateSchema,
      /** Only in the copy sent to the client whose SET_RATE caused this change. */
      requestId: RequestIdSchema.optional(),
    }),
  ),
  serverEvent('ERROR', ProtocolErrorSchema),
  /** Lesson 04: reply to PING. The client measures round-trip time from it. */
  serverEvent('PONG', z.object({ requestId: RequestIdSchema })),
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

export const SERVER_EVENT_TYPES: readonly ServerEventType[] = ServerEventSchema.options.map(
  (option) => option.shape.type.value,
);
