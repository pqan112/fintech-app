import { z } from 'zod';
import { SYMBOLS } from '../market.js';
import { MarketRateSchema, MarketSymbolSchema, RequestIdSchema } from './primitives.js';

/**
 * Client → server commands: { type, requestId, payload }.
 *
 * No seq/timestamp here: seq orders the SERVER's event streams (Lesson 05).
 * A command instead carries a requestId, which the server copies into its reply
 * (SUBSCRIBED, ECHO, ERROR...). That is request/response correlation over one socket.
 */
function clientCommand<const T extends string, P extends z.ZodType>(type: T, payload: P) {
  return z.object({ type: z.literal(type), requestId: RequestIdSchema, payload });
}

const symbolsPayload = z.object({
  symbols: z.array(MarketSymbolSchema).min(1).max(SYMBOLS.length),
});

export const ClientCommandSchema = z.discriminatedUnion('type', [
  clientCommand('SUBSCRIBE', symbolsPayload),
  clientCommand('UNSUBSCRIBE', symbolsPayload),
  clientCommand('ECHO', z.object({ text: z.string().max(1000) })),
  /** Debug control: change the GLOBAL simulator rate (one engine for all clients). */
  clientCommand('SET_RATE', z.object({ rate: MarketRateSchema })),
  /**
   * Lesson 04: application-level heartbeat. Browsers cannot send WebSocket ping frames,
   * so the client asks "are you there?" itself and expects PONG with the same requestId.
   */
  clientCommand('PING', z.object({})),
  /**
   * Lesson 04 debug control: the server kills this socket WITHOUT a close frame
   * (socket.terminate()), so the client sees code 1006, exactly like a real network failure.
   */
  clientCommand('DEBUG_DROP_CONNECTION', z.object({})),
  /**
   * Lesson 05: "I am missing frames of market:<symbol> from fromSeq on". The server answers
   * with a replay (frames re-sent + REPLAY_COMPLETE) or, if they are gone from its buffer,
   * with REPLAY_UNAVAILABLE (Lesson 06: the client then fetches a REST snapshot).
   */
  clientCommand(
    'RESYNC',
    z.object({ symbol: MarketSymbolSchema, fromSeq: z.number().int().positive() }),
  ),
]);

export type ClientCommand = z.infer<typeof ClientCommandSchema>;
export type ClientCommandType = ClientCommand['type'];

export const CLIENT_COMMAND_TYPES: readonly ClientCommandType[] = ClientCommandSchema.options.map(
  (option) => option.shape.type.value,
);
