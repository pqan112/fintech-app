import { z } from 'zod';
import { SYMBOLS } from '../market.js';
import { IsoTimestampSchema, MarketRateSchema, MarketSymbolSchema } from './primitives.js';
import { ProtocolErrorSchema, SeqCursorSchema, type ProtocolError } from './server-events.js';

/**
 * Client → server commands. Socket.IO migration: each command is its OWN Socket.IO event,
 * sent with an ACK (a callback the server calls with the answer):
 *
 *   client: await socket.timeout(5000).emitWithAck('SUBSCRIBE', { symbols: ['BTCUSDT'] })
 *   server: socket.on('SUBSCRIBE', (payload, ack) => ack({ ok: true, data: { subscriptions } }))
 *
 * Before (native ws) a command was { type, requestId, payload } and its answer was a separate
 * EVENT (SUBSCRIBED, PONG, REPLAY_COMPLETE...) carrying the same requestId, matched by hand on
 * both sides. The ack does that matching for us, and emitWithAck + timeout turns "no answer"
 * into a rejected promise. That is the main code Socket.IO saves.
 *
 * Both the payload and the reply are zod schemas: Socket.IO's TypeScript event types exist only
 * at compile time, the wire still carries `unknown`. The server validates payloads, the client
 * validates replies (Lesson 02 boundary rule, unchanged).
 */
const symbolsPayload = z.object({
  symbols: z.array(MarketSymbolSchema).min(1).max(SYMBOLS.length),
});

/** The full set of symbols this connection is subscribed to AFTER the command. */
const subscriptionsReply = z.object({ subscriptions: z.array(MarketSymbolSchema) });

const empty = z.object({});

export const COMMANDS = {
  SUBSCRIBE: { payload: symbolsPayload, reply: subscriptionsReply },
  UNSUBSCRIBE: { payload: symbolsPayload, reply: subscriptionsReply },
  ECHO: {
    payload: z.object({ text: z.string().max(1000) }),
    reply: z.object({ text: z.string() }),
  },
  /** Debug control: change the GLOBAL simulator rate (one engine for all clients). */
  SET_RATE: {
    payload: z.object({ rate: MarketRateSchema }),
    reply: z.object({ rate: MarketRateSchema }),
  },
  /**
   * Round-trip time for the debug panel. NOT a heartbeat any more: Engine.IO (the layer under
   * Socket.IO) pings every client and drops dead ones by itself (Lesson 04's job, now built in).
   */
  PING: { payload: empty, reply: z.object({ serverTime: IsoTimestampSchema }) },
  /** Debug: the server drops this transport, so the client sees "transport close" and reconnects. */
  DEBUG_DROP_CONNECTION: { payload: empty, reply: empty },
  /**
   * Lesson 05: "I am missing frames of market:<symbol> from fromSeq on". The server re-sends
   * them as ordinary 'event' frames, THEN answers the ack. Socket.IO keeps the order of packets
   * on one socket, so the replayed frames are always processed before the reply.
   * Lesson 06: frames already gone from the buffer → 'unavailable' → the client fetches the
   * REST snapshot.
   */
  RESYNC: {
    payload: z.object({ symbol: MarketSymbolSchema, fromSeq: z.number().int().positive() }),
    reply: z.discriminatedUnion('status', [
      z.object({
        status: z.literal('replayed'),
        symbol: MarketSymbolSchema,
        fromSeq: z.number().int().positive(),
        /** fromSeq - 1 means there was nothing to re-send. */
        toSeq: SeqCursorSchema,
      }),
      z.object({
        status: z.literal('unavailable'),
        symbol: MarketSymbolSchema,
        /** What the buffer still holds, for the debug log: oldestSeq..lastSeq. */
        oldestSeq: SeqCursorSchema,
        lastSeq: SeqCursorSchema,
      }),
    ]),
  },
} as const;

type Commands = typeof COMMANDS;
export type CommandType = keyof Commands;
export type CommandPayload<T extends CommandType> = z.infer<Commands[T]['payload']>;
export type CommandReply<T extends CommandType> = z.infer<Commands[T]['reply']>;
export type ResyncReply = CommandReply<'RESYNC'>;

/** A validated command, as a discriminated union: `switch (command.type)` narrows the payload. */
export type ClientCommand = {
  [T in CommandType]: { type: T; payload: CommandPayload<T> };
}[CommandType];

/** What the server passes to the ack callback. Errors travel in the ack, not as a separate event. */
export type CommandAck<T extends CommandType> =
  { ok: true; data: CommandReply<T> } | { ok: false; error: ProtocolError };

export const COMMAND_TYPES = Object.keys(COMMANDS) as CommandType[];

export function isCommandType(value: string): value is CommandType {
  return Object.hasOwn(COMMANDS, value);
}

/** Built once per command type: { ok: true, data } | { ok: false, error }. */
export const COMMAND_ACK_SCHEMAS = Object.fromEntries(
  COMMAND_TYPES.map((type) => [
    type,
    z.discriminatedUnion('ok', [
      z.object({ ok: z.literal(true), data: COMMANDS[type].reply }),
      z.object({ ok: z.literal(false), error: ProtocolErrorSchema }),
    ]),
  ]),
) as unknown as { [T in CommandType]: z.ZodType<CommandAck<T>> };
