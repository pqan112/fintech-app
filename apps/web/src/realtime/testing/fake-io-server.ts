import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  SERVER_EVENT,
  SOCKET_PATH,
  type CommandAck,
  type CommandPayload,
  type CommandType,
} from '@fintech/shared';
import { Server, type Socket } from 'socket.io';

type Handler<T extends CommandType> = (payload: CommandPayload<T>) => CommandAck<T> | undefined;

/**
 * A REAL Socket.IO server for client tests (replaces the old FakeWebSocket).
 * The test decides what each command answers (`reply`); undefined = never ack (timeout).
 * Real server + real client: the tests exercise socket.io-client's own reconnect and acks.
 */
export async function startFakeIoServer() {
  const http = createServer();
  const io = new Server(http, { path: SOCKET_PATH });
  await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;

  const commands: Array<{ type: string; payload: unknown }> = [];
  const handlers: { [T in CommandType]?: Handler<T> } = {
    SUBSCRIBE: (p) => ({ ok: true, data: { subscriptions: p.symbols } }),
    UNSUBSCRIBE: () => ({ ok: true, data: { subscriptions: [] } }),
    ECHO: (p) => ({ ok: true, data: { text: p.text } }),
    PING: () => ({ ok: true, data: { serverTime: new Date().toISOString() } }),
  };
  let current: Socket | null = null;
  let connections = 0;
  const waiters: Array<() => void> = [];

  io.on('connection', (socket) => {
    current = socket;
    connections += 1;
    waiters.splice(0).forEach((wake) => wake());
    socket.onAny((type: string, payload: unknown, ack?: (value: unknown) => void) => {
      commands.push({ type, payload });
      const handler = handlers[type as CommandType] as ((p: unknown) => unknown) | undefined;
      const answer = handler?.(payload);
      if (answer !== undefined && typeof ack === 'function') ack(answer);
    });
  });

  return {
    url,
    commands,
    /** Override what a command answers. */
    reply<T extends CommandType>(type: T, handler: Handler<T>) {
      (handlers as Record<string, unknown>)[type] = handler;
    },
    /** Push a frame (anything: the client must validate it). */
    send(frame: unknown) {
      current?.emit(SERVER_EVENT, frame);
    },
    /** Resolves once the server has seen `count` connections in total. */
    async connections(count: number) {
      while (connections < count) await new Promise<void>((wake) => waiters.push(wake));
    },
    /** Network failure seen from the client: "transport close", then automatic reconnect. */
    dropTransport() {
      current?.conn.close();
    },
    /** Server-side disconnect: "io server disconnect", the client does NOT reconnect. */
    kick() {
      current?.disconnect(true);
    },
    get connected() {
      return current?.connected ?? false;
    },
    async close() {
      io.disconnectSockets(true);
      await new Promise<void>((resolve) => io.close(() => resolve()));
    },
  };
}

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Polls until `check` stops throwing (network delivery is asynchronous). */
export async function eventually(check: () => void, timeoutMs = 2000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      check();
      return;
    } catch (err) {
      if (Date.now() > deadline) throw err;
      await sleep(5);
    }
  }
}
