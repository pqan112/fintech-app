import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { parseServerEvent, ServerMetricsResponseSchema, type ServerEvent } from '@fintech/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { RATE_LIMIT_CLOSE_AFTER } from './client-connection.js';
import { RealtimeModule } from './realtime.module.js';
import { createWsAdapter, MAX_FRAME_BYTES } from './ws-adapter.js';

/**
 * Lesson 14: the defences at the edge, against a real Nest app and real sockets.
 * Uses the `ws` client (not the global WebSocket) because it can set the Origin header,
 * which is exactly what a page on another site would send.
 */
describe('realtime security (Lesson 14)', () => {
  let app: INestApplication;
  let url: string;
  let http: string;
  const sockets: WebSocket[] = [];

  beforeEach(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [RealtimeModule] }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    app.useWebSocketAdapter(createWsAdapter(app, new Set(['http://localhost:5173'])));
    await app.listen(0);
    const { port } = app.getHttpServer().address() as AddressInfo;
    url = `ws://127.0.0.1:${port}/ws`;
    http = `http://127.0.0.1:${port}`;
  });

  afterEach(async () => {
    for (const s of sockets.splice(0)) s.terminate();
    await app.close();
  });

  function open(origin?: string) {
    const socket = new WebSocket(url, origin ? { origin } : {});
    sockets.push(socket);
    const events: ServerEvent[] = [];
    socket.on('message', (data) => {
      const parsed = parseServerEvent(String(data));
      if (parsed.ok) events.push(parsed.value);
    });
    const closed = new Promise<number>((resolve) => socket.on('close', (code) => resolve(code)));
    const opened = new Promise<void>((resolve, reject) => {
      socket.on('open', () => resolve());
      socket.on('unexpected-response', (_req, res) => reject(new Error(`HTTP ${res.statusCode}`)));
      socket.on('error', () => undefined);
    });
    return { socket, events, opened, closed };
  }

  const metrics = async () =>
    ServerMetricsResponseSchema.parse(await (await fetch(`${http}/metrics`)).json());

  it('a page from a foreign Origin never gets a socket (HTTP 401 on upgrade)', async () => {
    const evil = open('http://evil.example');
    await expect(evil.opened).rejects.toThrow('HTTP 401');
    expect((await metrics()).totals.originRejected).toBe(1);
  });

  it('the allowed Origin, and non-browser clients (no Origin), connect', async () => {
    await open('http://localhost:5173').opened;
    await open().opened;
    expect((await metrics()).connections).toBe(2);
  });

  it('flood: about one burst of replies, ONE RATE_LIMITED error, then close 1008', async () => {
    const client = open();
    await client.opened;
    const frame = JSON.stringify({ type: 'PING', requestId: 'p', payload: {} });
    for (let i = 0; i < 40 + RATE_LIMIT_CLOSE_AFTER + 10; i++) client.socket.send(frame);
    expect(await client.closed).toBe(1008);
    const pongs = client.events.filter((e) => e.type === 'PONG').length;
    const errors = client.events.filter((e) => e.type === 'ERROR');
    expect(pongs).toBeGreaterThanOrEqual(40);
    expect(pongs).toBeLessThan(50); // a few tokens may refill while the loop runs
    expect(errors.map((e) => e.type === 'ERROR' && e.payload.code)).toEqual(['RATE_LIMITED']);
    const m = await metrics();
    expect(m.totals.rateLimitCloses).toBe(1);
    expect(m.totals.rateLimited).toBeGreaterThanOrEqual(RATE_LIMIT_CLOSE_AFTER);
  });

  it('a frame bigger than 16 KB is refused by ws itself: close 1009, never parsed', async () => {
    const client = open();
    await client.opened;
    client.socket.send('x'.repeat(MAX_FRAME_BYTES + 1));
    expect(await client.closed).toBe(1009);
  });

  it('/metrics counts frames and exposes event loop lag and memory', async () => {
    const client = open();
    await client.opened;
    client.socket.send('not json');
    await new Promise((resolve) => setTimeout(resolve, 50));
    const m = await metrics();
    expect(m.totals.framesIn).toBe(1);
    expect(m.totals.rejected).toEqual({ INVALID_JSON: 1 });
    expect(m.totals.framesOut).toBeGreaterThanOrEqual(3); // WELCOME, SIMULATOR_STATUS, ERROR
    expect(m.memory.rssMb).toBeGreaterThan(0);
  });
});
