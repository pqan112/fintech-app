import { z } from 'zod';
import {
  CLIENT_COMMAND_TYPES,
  ClientCommandSchema,
  type ClientCommand,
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
 */
export type ParseResult<T> = { ok: true; value: T } | { ok: false; error: ProtocolError };

export function parseServerEvent(raw: string): ParseResult<ServerEvent> {
  return parseFrame(raw, ServerEventSchema, SERVER_EVENT_TYPES);
}

export function parseClientCommand(raw: string): ParseResult<ClientCommand> {
  return parseFrame(raw, ClientCommandSchema, CLIENT_COMMAND_TYPES);
}

function parseFrame<T>(
  raw: string,
  schema: z.ZodType<T>,
  knownTypes: readonly string[],
): ParseResult<T> {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return fail({ code: 'INVALID_JSON', message: 'Frame is not valid JSON' });
  }

  const result = schema.safeParse(json);
  if (result.success) return { ok: true, value: result.data };

  // Best effort: copy the requestId back so the sender can match the error to its command.
  const requestId = readString(json, 'requestId');
  const type = readString(json, 'type');
  if (type !== undefined && !knownTypes.includes(type)) {
    return fail({
      code: 'UNSUPPORTED_TYPE',
      message: `Unsupported type "${type.slice(0, 64)}"`,
      requestId,
    });
  }
  return fail({ code: 'INVALID_MESSAGE', message: z.prettifyError(result.error), requestId });
}

function fail(error: ProtocolError): { ok: false; error: ProtocolError } {
  // Drop an undefined requestId so the error serialises cleanly.
  if (error.requestId === undefined) delete error.requestId;
  return { ok: false, error };
}

/** Reads a string field from an unvalidated value; anything else (or a too-long id) gives undefined. */
function readString(value: unknown, key: string): string | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const field = (value as Record<string, unknown>)[key];
  return typeof field === 'string' && field.length <= 64 ? field : undefined;
}
