import type { INestApplicationContext } from '@nestjs/common';
import { WsAdapter } from '@nestjs/platform-ws';
import type { IncomingMessage } from 'node:http';
import { ServerMetrics } from '../observability/server-metrics.js';
import { SLOW_TERMINATE_BYTES } from './client-connection.js';
import { allowedOrigins, isAllowedOrigin } from './origin.js';

/** The one "event" name every frame is routed to. Our own parser dispatches from there. */
export const RAW_FRAME = 'raw-frame';

/**
 * Lesson 14: the largest client frame accepted. Our biggest command (SUBSCRIBE with every
 * symbol) is ~150 bytes, so 16 KB is generous. Bigger → ws closes the socket with 1009
 * ("message too big") BEFORE reading it into memory or parsing it.
 */
export const MAX_FRAME_BYTES = 16 * 1024;

type CreateOptions = Parameters<WsAdapter['create']>[1];
interface VerifyInfo {
  origin: string;
  secure: boolean;
  req: IncomingMessage;
}

/**
 * Split of responsibilities:
 * - Nest's WsAdapter keeps the TRANSPORT concerns it already does well: maxPayload,
 *   backpressure on its own replies, graceful close.
 * - We own the PROTOCOL. The default parser would JSON.parse and route by `event`, silently
 *   dropping anything it cannot route. Instead every frame goes, as raw text, to one handler
 *   (@SubscribeMessage(RAW_FRAME)) that validates it with zod and answers ERROR when it is bad.
 * - Lesson 14: the UPGRADE is checked too. verifyClient runs before the HTTP request becomes
 *   a WebSocket: a page from a foreign Origin gets HTTP 401 and never gets a socket.
 *
 * Used by main.ts and by the integration tests, so both run the same pipeline.
 */
export function createWsAdapter(
  app: INestApplicationContext,
  origins: Set<string> = allowedOrigins(),
): WsAdapter {
  const metrics = () => app.get(ServerMetrics, { strict: false });

  class GuardedWsAdapter extends WsAdapter {
    override create(port: number, options?: CreateOptions) {
      return super.create(port, {
        ...options,
        verifyClient: (info: VerifyInfo) => {
          const ok = isAllowedOrigin(info.origin, origins);
          if (!ok) metrics().originRejection();
          return ok;
        },
      });
    }
  }

  return new GuardedWsAdapter(app, {
    messageParser: (data: unknown) => ({ event: RAW_FRAME, data: String(data) }),
    maxPayload: MAX_FRAME_BYTES,
    // Nest's own limit for replies it sends; ours (ClientConnection) covers frames we send.
    maxSendBufferSize: SLOW_TERMINATE_BYTES,
  });
}
