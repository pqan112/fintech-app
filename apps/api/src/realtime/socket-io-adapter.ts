import type { INestApplicationContext } from '@nestjs/common';
import { IoAdapter } from '@nestjs/platform-socket.io';
import { SOCKET_PATH } from '@fintech/shared';
import type { Server, ServerOptions } from 'socket.io';
import { ServerMetrics } from '../observability/server-metrics.js';
import { allowedOrigins, isAllowedOrigin } from './origin.js';

/** Same URL as before the migration (shared with the web client). */
export { SOCKET_PATH };

/**
 * Lesson 14: the largest client message accepted. Our biggest command (SUBSCRIBE with every
 * symbol) is ~100 bytes, so 16 KB is generous. Bigger → Engine.IO closes the connection
 * BEFORE decoding it (was ws maxPayload + close 1009).
 */
export const MAX_FRAME_BYTES = 16 * 1024;

/**
 * Engine.IO heartbeat. The server pings every 10 s; no pong within 5 s → the connection is dead.
 * Replaces Lesson 04's hand-written PING/PONG on the client AND ws ping/terminate on the server.
 */
export const PING_INTERVAL_MS = 10_000;
export const PING_TIMEOUT_MS = 5_000;

/**
 * Socket.IO migration: Nest's IoAdapter (instead of WsAdapter) with our transport policy.
 *
 * What Socket.IO now does for us (was hand-written):
 * - framing + JSON decoding of every message (was a custom messageParser + parseClientCommand);
 * - heartbeat and dead-peer detection (was ClientConnection.heartbeat + a 10 s timer);
 * - message size limit (maxHttpBufferSize, was maxPayload);
 * - long-polling fallback when a proxy blocks WebSocket (we had none).
 *
 * What we still decide (security, Lesson 14):
 * - allowRequest: the Origin allowlist, checked on the handshake, before any socket exists.
 *   Browsers do not apply CORS to WebSocket, so this check is ours to do.
 *
 * Used by main.ts and the integration tests, so both run the same pipeline.
 */
export function createIoAdapter(
  app: INestApplicationContext,
  origins: Set<string> = allowedOrigins(),
): IoAdapter {
  // Lazy: the adapter is created before the module graph resolves.
  const metrics = () => app.get(ServerMetrics, { strict: false });

  class GuardedIoAdapter extends IoAdapter {
    override createIOServer(port: number | undefined, options?: ServerOptions): Server {
      const guarded: Partial<ServerOptions> = {
        ...options,
        path: SOCKET_PATH,
        // Do not serve /ws/socket.io.js: the web app bundles socket.io-client itself.
        serveClient: false,
        maxHttpBufferSize: MAX_FRAME_BYTES,
        pingInterval: PING_INTERVAL_MS,
        pingTimeout: PING_TIMEOUT_MS,
        allowRequest: (req, callback) => {
          const ok = isAllowedOrigin(req.headers.origin, origins);
          if (!ok) metrics().originRejection();
          // Refused → the client gets HTTP 403 and a connect_error; no socket is ever created.
          callback(ok ? null : 'origin not allowed', ok);
        },
        // connectionStateRecovery stays OFF on purpose: seq + RESYNC (Lesson 05) is our one
        // recovery mechanism. Two overlapping mechanisms would make gaps hard to reason about.
      };
      return super.createIOServer(port, guarded as ServerOptions);
    }
  }

  return new GuardedIoAdapter(app);
}
