import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { Server } from 'socket.io';
import { startPriceFeed } from './price-feed.ts';
import {
  isDemoSymbol,
  type ClientToServerEvents,
  type OrderRequest,
  type ServerToClientEvents,
} from './protocol.ts';

export interface DemoServerOptions {
  /** 0 = any free port (tests). */
  port?: number;
  /** Price ticks per symbol per second. */
  ticksPerSecond?: number;
  /**
   * Socket.IO >= 4.6 "connection state recovery": after a SHORT drop (≤ this many ms) the
   * server replays the missed events and restores the rooms. 0 = feature off.
   */
  recoveryMs?: number;
}

export interface ReceivedOrder {
  order: OrderRequest;
  receivedAt: number;
}

export type DemoIo = Server<ClientToServerEvents, ServerToClientEvents>;

export interface DemoServer {
  io: DemoIo;
  port: number;
  /** Every placeOrder the server got, in arrival order. */
  orders: ReceivedOrder[];
  close: () => Promise<void>;
}

/**
 * Lesson 13: the same ideas as apps/api (prices per symbol, subscribe, a command with a
 * reply), written the Socket.IO way. Read it next to realtime.gateway.ts + command-handler.ts.
 *
 *   our protocol                          Socket.IO
 *   SUBSCRIBE {requestId} → SUBSCRIBED     emit('subscribe', s, ack) → ack(reply)
 *   ConnectionRegistry + subscribersOf     socket.join(symbol) + io.to(symbol).emit
 *   PING/PONG (app level, Lesson 04)       built in (Engine.IO "2"/"3")
 *   seq + RESYNC + ring buffer (L05)       connectionStateRecovery (short drops only, no seq)
 *   zod parse at the boundary (L02)        nothing: validate by hand (see placeOrder)
 */
export async function createDemoServer(options: DemoServerOptions = {}): Promise<DemoServer> {
  const http = createServer();
  const io: DemoIo = new Server(http, {
    // Same idea as our ws adapter's maxPayload: refuse huge frames.
    maxHttpBufferSize: 64 * 1024,
    // Engine.IO heartbeat: server sends "2" (ping) every 5 s, client must answer "3" in 3 s.
    pingInterval: 5_000,
    pingTimeout: 3_000,
    ...(options.recoveryMs
      ? {
          connectionStateRecovery: {
            maxDisconnectionDuration: options.recoveryMs,
            skipMiddlewares: true,
          },
        }
      : {}),
  });
  const orders: ReceivedOrder[] = [];

  io.on('connection', (socket) => {
    socket.on('subscribe', (symbol, ack) => {
      // Types say DemoSymbol, the wire says "anything". Validate.
      if (typeof ack !== 'function') return;
      if (!isDemoSymbol(symbol)) {
        ack({ ok: false, error: `unknown symbol ${String(symbol)}` });
        return;
      }
      void socket.join(symbol);
      ack({ ok: true, rooms: [...socket.rooms].filter((room) => room !== socket.id) });
    });

    socket.on('placeOrder', (order, ack) => {
      if (typeof ack !== 'function') return;
      if (typeof order !== 'object' || order === null || !isDemoSymbol(order.symbol)) {
        ack({ ok: false, error: 'invalid order' });
        return;
      }
      const receivedAt = Date.now();
      orders.push({ order, receivedAt });
      ack({ ok: true, clientOrderId: order.clientOrderId, receivedAt });
    });

    socket.on('slow', () => {
      // Never calls the ack: the client's timeout fires.
    });
  });

  const stopFeed = startPriceFeed(options.ticksPerSecond ?? 10, (tick) => {
    // A room is a server-side Set of sockets. Only BTCUSDT members get BTCUSDT ticks.
    io.to(tick.symbol).emit('price', tick);
  });

  await new Promise<void>((resolve) => http.listen(options.port ?? 0, resolve));
  const port = (http.address() as AddressInfo).port;

  return {
    io,
    port,
    orders,
    close: async () => {
      stopFeed();
      await io.close(); // disconnects every socket and closes the HTTP server
    },
  };
}

// `pnpm --filter @fintech/socketio-demo server`
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT ?? 3001);
  const server = await createDemoServer({ port, ticksPerSecond: 2, recoveryMs: 10_000 });
  console.log(`Socket.IO demo on http://localhost:${server.port} (path /socket.io/)`);
  server.io.on('connection', (socket) => {
    console.log(`connect    ${socket.id} recovered=${socket.recovered}`);
    socket.on('disconnect', (reason) => console.log(`disconnect ${socket.id} (${reason})`));
  });
  process.on('SIGINT', () => void server.close().then(() => process.exit(0)));
}
