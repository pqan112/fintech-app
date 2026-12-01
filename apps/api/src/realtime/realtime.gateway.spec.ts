import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import { WsAdapter } from '@nestjs/platform-ws';
import { Test } from '@nestjs/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RealtimeModule } from './realtime.module.js';

interface Frame {
  event: string;
  data: unknown;
}

/**
 * Integration test: real Nest app, real HTTP upgrade, real WebSocket frames.
 * The client is Node's built-in WebSocket (same API as the browser's).
 */
describe('RealtimeGateway', () => {
  let app: INestApplication;
  let url: string;
  const sockets: WebSocket[] = [];

  beforeEach(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [RealtimeModule] }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    app.useWebSocketAdapter(new WsAdapter(app));
    await app.listen(0); // port 0: the OS picks a free port
    const { port } = app.getHttpServer().address() as AddressInfo;
    url = `ws://127.0.0.1:${port}/ws`;
  });

  afterEach(async () => {
    for (const s of sockets.splice(0)) s.close();
    await app.close();
  });

  /** Opens a socket and returns a helper that waits for the next frame of a given event. */
  async function connect() {
    const socket = new WebSocket(url);
    sockets.push(socket);
    const frames: Frame[] = [];
    const waiters: Array<() => void> = [];
    socket.addEventListener('message', (ev) => {
      frames.push(JSON.parse(String(ev.data)) as Frame);
      waiters.splice(0).forEach((wake) => wake());
    });
    await new Promise<void>((resolve, reject) => {
      socket.addEventListener('open', () => resolve(), { once: true });
      socket.addEventListener('error', () => reject(new Error('connect failed')), { once: true });
    });

    async function next(event: string): Promise<Frame> {
      for (;;) {
        const index = frames.findIndex((f) => f.event === event);
        if (index !== -1) return frames.splice(index, 1)[0]!;
        await new Promise<void>((wake) => waiters.push(wake));
      }
    }
    return { socket, next };
  }

  it('sends a welcome frame with a client id on connect', async () => {
    const { next } = await connect();
    const welcome = await next('welcome');
    expect(welcome.data).toMatchObject({ clientId: expect.any(String) });
  });

  it('echoes data back to the sender', async () => {
    const { socket, next } = await connect();
    socket.send(JSON.stringify({ event: 'echo', data: { hello: 'world' } }));
    const echo = await next('echo');
    expect(echo.data).toEqual({ hello: 'world' });
  });

  it('pushes server-time without the client asking', async () => {
    const { next } = await connect();
    const tick = await next('server-time');
    expect(typeof tick.data).toBe('string');
    expect(Number.isNaN(Date.parse(tick.data as string))).toBe(false);
  });

  it('gives each connection its own id', async () => {
    const a = await connect();
    const b = await connect();
    const [wa, wb] = await Promise.all([a.next('welcome'), b.next('welcome')]);
    expect((wa.data as { clientId: string }).clientId).not.toBe(
      (wb.data as { clientId: string }).clientId,
    );
  });
});
