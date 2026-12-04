import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  parseCommandAck,
  parseServerEvent,
  SERVER_EVENT,
  type CommandAck,
  type CommandPayload,
  type CommandType,
  type ServerEvent,
  type ServerEventOf,
  type ServerEventType,
} from '@fintech/shared';
import { io, type Socket } from 'socket.io-client';
import { RealtimeModule } from '../realtime.module.js';
import { createIoAdapter, SOCKET_PATH } from '../socket-io-adapter.js';

/**
 * Lesson 15: retries `check` until it stops throwing. Use it to wait for something that WILL
 * happen (a frame, a counter). A fixed sleep is either too short on a slow CI machine (flaky)
 * or too long everywhere else (slow). Keep fixed sleeps for proving that something does NOT happen.
 */
export async function eventually(check: () => void | Promise<void>, timeoutMs = 2000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      await check();
      return;
    } catch (err) {
      if (Date.now() > deadline) throw err;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }
}

/**
 * Integration-test harness: real Nest app, real Socket.IO server, real socket.io-client.
 * Every pushed frame and every ack is run through the SHARED parsers, so the tests also prove
 * the server never sends something the web client would reject.
 */
export async function startTestApp(origins = new Set(['http://localhost:5173'])) {
  const moduleRef = await Test.createTestingModule({ imports: [RealtimeModule] }).compile();
  const app: INestApplication = moduleRef.createNestApplication({ logger: false });
  app.useWebSocketAdapter(createIoAdapter(app, origins));
  await app.listen(0); // port 0: the OS picks a free port
  const { port } = app.getHttpServer().address() as AddressInfo;
  const base = `http://127.0.0.1:${port}`;
  const sockets: Socket[] = [];

  /** Opens a client. reconnection off: a test decides itself when to reconnect. */
  function open(options: { origin?: string } = {}) {
    const socket = io(base, {
      path: SOCKET_PATH,
      transports: ['websocket'],
      reconnection: false,
      forceNew: true,
      extraHeaders: options.origin ? { origin: options.origin } : {},
    });
    sockets.push(socket);
    const frames: ServerEvent[] = [];
    const all: ServerEvent[] = [];
    const waiters: Array<() => void> = [];
    socket.on(SERVER_EVENT, (value: unknown) => {
      const result = parseServerEvent(value);
      if (!result.ok) throw new Error(`server sent an invalid frame: ${result.error.message}`);
      frames.push(result.value);
      all.push(result.value);
      waiters.splice(0).forEach((wake) => wake());
    });
    const connected = new Promise<void>((resolve, reject) => {
      socket.once('connect', () => resolve());
      socket.once('connect_error', (err) => reject(err));
    });
    const disconnected = new Promise<string>((resolve) => socket.once('disconnect', resolve));

    /** Waits for (and removes) the next pushed event of a type; optional extra filter. */
    async function next<T extends ServerEventType>(
      type: T,
      match: (e: ServerEventOf<T>) => boolean = () => true,
    ): Promise<ServerEventOf<T>> {
      for (;;) {
        const index = frames.findIndex((f) => f.type === type && match(f as ServerEventOf<T>));
        if (index !== -1) return frames.splice(index, 1)[0] as ServerEventOf<T>;
        await new Promise<void>((wake) => waiters.push(wake));
      }
    }

    /** Sends a command and returns its validated ack. */
    async function command<T extends CommandType>(
      type: T,
      payload: CommandPayload<T>,
    ): Promise<CommandAck<T>> {
      const raw: unknown = await socket.timeout(2000).emitWithAck(type, payload);
      const result = parseCommandAck(type, raw);
      if (!result.ok) throw new Error(`invalid ack: ${result.error.message}`);
      return result.value;
    }

    return { socket, next, all, command, connected, disconnected };
  }

  /** open() + wait for the connection. */
  async function connect(options: { origin?: string } = {}) {
    const client = open(options);
    await client.connected;
    return client;
  }

  async function close() {
    for (const s of sockets.splice(0)) s.disconnect();
    await app.close();
  }

  return { app, http: base, open, connect, close };
}
