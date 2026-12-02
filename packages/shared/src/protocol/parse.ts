import { z } from 'zod';
import {
  COMMAND_ACK_SCHEMAS,
  COMMANDS,
  isCommandType,
  type ClientCommand,
  type CommandAck,
  type CommandType,
} from './client-commands.js';
import {
  SERVER_EVENT_TYPES,
  ServerEventSchema,
  type ProtocolError,
  type ServerEvent,
} from './server-events.js';

/**
 * Boundary validation. Data from the network is `unknown` until one of these functions
 * says otherwise. They never throw: a bad frame is an expected input, not a bug,
 * so the caller gets a value it must handle.
 *
 * Socket.IO migration: the input is a value Socket.IO has already JSON-decoded, not raw text.
 * Decoding is the library's job now; deciding whether the value is VALID is still ours.
 */
export type ParseResult<T> = { ok: true; value: T } | { ok: false; error: ProtocolError };

/** A pushed 'event' frame (server → client). */
export function parseServerEvent(value: unknown): ParseResult<ServerEvent> {
  const result = ServerEventSchema.safeParse(value);
  if (result.success) return { ok: true, value: result.data };
  const type = readType(value);
  if (type !== undefined && !(SERVER_EVENT_TYPES as readonly string[]).includes(type)) {
    return fail('UNSUPPORTED_TYPE', `Unsupported type "${type.slice(0, 64)}"`);
  }
  return fail('INVALID_MESSAGE', z.prettifyError(result.error));
}

/** A command (client → server): the Socket.IO event name is the type, its first argument the payload. */
export function parseCommand(type: string, payload: unknown): ParseResult<ClientCommand> {
  if (!isCommandType(type))
    return fail('UNSUPPORTED_TYPE', `Unsupported type "${type.slice(0, 64)}"`);
  const result = COMMANDS[type].payload.safeParse(payload);
  if (!result.success) return fail('INVALID_MESSAGE', z.prettifyError(result.error));
  return { ok: true, value: { type, payload: result.data } as ClientCommand };
}

/** The value the server passed to a command's ack (validated on the client). */
export function parseCommandAck<T extends CommandType>(
  type: T,
  value: unknown,
): ParseResult<CommandAck<T>> {
  const result = COMMAND_ACK_SCHEMAS[type].safeParse(value);
  if (result.success) return { ok: true, value: result.data };
  return fail('INVALID_MESSAGE', z.prettifyError(result.error));
}

function fail(code: ProtocolError['code'], message: string): { ok: false; error: ProtocolError } {
  return { ok: false, error: { code, message } };
}

/** Reads `type` from an unvalidated value; anything else gives undefined. */
function readType(value: unknown): string | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const field = (value as Record<string, unknown>).type;
  return typeof field === 'string' ? field : undefined;
}
