import type { INestApplicationContext } from '@nestjs/common';
import { WsAdapter } from '@nestjs/platform-ws';

/** The one "event" name every frame is routed to. Our own parser dispatches from there. */
export const RAW_FRAME = 'raw-frame';

/**
 * Split of responsibilities:
 * - Nest's WsAdapter keeps the TRANSPORT concerns it already does well: maxPayload (1 MB),
 *   backpressure (pauses reading a client that does not read its replies), graceful close.
 * - We own the PROTOCOL. The default parser would JSON.parse and route by `event`, silently
 *   dropping anything it cannot route. Instead every frame goes, as raw text, to one handler
 *   (@SubscribeMessage(RAW_FRAME)) that validates it with zod and answers ERROR when it is bad.
 *
 * Used by main.ts and by the integration tests, so both run the same pipeline.
 */
export function createWsAdapter(app: INestApplicationContext): WsAdapter {
  return new WsAdapter(app, {
    messageParser: (data: unknown) => ({ event: RAW_FRAME, data: String(data) }),
  });
}
