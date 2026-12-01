import { z } from 'zod';
import { SYMBOLS } from '../market.js';
import { MarketSymbolSchema, RequestIdSchema } from './primitives.js';

/**
 * Client → server commands: { type, requestId, payload }.
 *
 * No seq/timestamp here: seq orders the SERVER's event stream (Lesson 05).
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
]);

export type ClientCommand = z.infer<typeof ClientCommandSchema>;
export type ClientCommandType = ClientCommand['type'];

export const CLIENT_COMMAND_TYPES: readonly ClientCommandType[] = ClientCommandSchema.options.map(
  (option) => option.shape.type.value,
);
