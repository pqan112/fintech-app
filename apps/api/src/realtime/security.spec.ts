import { ServerMetricsResponseSchema } from '@fintech/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RATE_LIMIT_CLOSE_AFTER } from './client-connection.js';
import { MAX_FRAME_BYTES } from './socket-io-adapter.js';
import { eventually, startTestApp } from './testing/io-test-app.js';

/**
 * Lesson 14: the defences at the edge, after the Socket.IO migration.
 * The Node client sets the Origin header itself (extraHeaders), exactly what a page on
 * another site would send.
 */
describe('realtime security (Lesson 14, Socket.IO)', () => {
  let t: Awaited<ReturnType<typeof startTestApp>>;
  beforeEach(async () => {
    t = await startTestApp(new Set(['http://localhost:5173']));
  });
  afterEach(async () => {
    await t.close();
  });

  const metrics = async () =>
    ServerMetricsResponseSchema.parse(await (await fetch(`${t.http}/metrics`)).json());

  it('a page from a foreign Origin never gets a socket (allowRequest refuses the handshake)', async () => {
    const evil = t.open({ origin: 'http://evil.example' });
    await expect(evil.connected).rejects.toThrow();
    expect((await metrics()).totals.originRejected).toBe(1);
  });

  it('the allowed Origin, and non-browser clients (no Origin), connect', async () => {
    await t.connect({ origin: 'http://localhost:5173' });
    await t.connect();
    expect((await metrics()).connections).toBe(2);
  });

  it('flood: one burst answered, ONE RATE_LIMITED ack, then "io server disconnect"', async () => {
    const client = await t.connect();
    const acks: unknown[] = [];
    for (let i = 0; i < 40 + RATE_LIMIT_CLOSE_AFTER + 10; i++) {
      // Plain emit with a callback: emitWithAck would reject on the silent refusals.
      client.socket.emit('ECHO', { text: `spam ${i}` }, (ack: unknown) => acks.push(ack));
    }
    // Server-side disconnect: Socket.IO's client will NOT reconnect by itself.
    expect(await client.disconnected).toBe('io server disconnect');
    const ok = acks.filter((a) => (a as { ok: boolean }).ok).length;
    const limited = acks.filter((a) => !(a as { ok: boolean }).ok);
    expect(ok).toBeGreaterThanOrEqual(40);
    expect(ok).toBeLessThan(50); // a few tokens may refill while the loop runs
    expect(limited).toEqual([
      { ok: false, error: expect.objectContaining({ code: 'RATE_LIMITED' }) },
    ]);
    const m = await metrics();
    expect(m.totals.rateLimitCloses).toBe(1);
    expect(m.totals.rateLimited).toBeGreaterThanOrEqual(RATE_LIMIT_CLOSE_AFTER);
  });

  it('a message bigger than 16 KB is refused by Engine.IO itself: connection closed, never parsed', async () => {
    const client = await t.connect();
    client.socket.emit('ECHO', { text: 'x'.repeat(MAX_FRAME_BYTES + 1) });
    expect(await client.disconnected).toBe('transport close');
    expect((await metrics()).totals.framesIn).toBe(0);
  });

  it('/metrics counts packets, rejections, event loop lag and memory', async () => {
    const client = await t.connect();
    const raw: unknown = await client.socket.timeout(2000).emitWithAck('NOPE', {});
    expect(raw).toMatchObject({ ok: false });
    // Lesson 15: poll until the counter moved, instead of a fixed 50 ms.
    let m = await metrics();
    await eventually(async () => {
      m = await metrics();
      expect(m.totals.framesIn).toBe(1);
    });
    expect(m.totals.rejected).toEqual({ UNSUPPORTED_TYPE: 1 });
    expect(m.totals.framesOut).toBeGreaterThanOrEqual(3); // WELCOME, SIMULATOR_STATUS, the ack
    expect(m.memory.rssMb).toBeGreaterThan(0);
  });
});
