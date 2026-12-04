import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { MarketSymbol, ServerEvent } from '@fintech/shared';
import { CommandError, SocketClient } from './socket-client';
import { eventually, sleep, startFakeIoServer } from './testing/fake-io-server';

/**
 * SocketClient against a real Socket.IO server. What used to be ~360 lines of fake-socket
 * tests for backoff / heartbeat / requestId is now socket.io-client's job; these tests cover
 * what is still OURS: state, the offline guard, ack validation, re-subscribe after a new session.
 */
describe('SocketClient (Socket.IO)', () => {
  let server: Awaited<ReturnType<typeof startFakeIoServer>>;
  let client: SocketClient;

  beforeEach(async () => {
    server = await startFakeIoServer();
    client = new SocketClient(server.url, {
      transports: ['websocket'],
      reconnectionDelay: 20,
      reconnectionDelayMax: 50,
      ackTimeoutMs: 200,
    });
  });
  afterEach(async () => {
    client.dispose();
    await server.close();
  });

  async function connected() {
    client.connect();
    expect(client.getSnapshot().state).toBe('CONNECTING');
    await eventually(() => expect(client.getSnapshot().state).toBe('CONNECTED'));
  }

  it('connects, and a command resolves with the validated ack data', async () => {
    await connected();
    await expect(client.request('ECHO', { text: 'hi' })).resolves.toEqual({ text: 'hi' });
  });

  it('an error ack rejects with the server code', async () => {
    server.reply('ECHO', () => ({ ok: false, error: { code: 'RATE_LIMITED', message: 'slow' } }));
    await connected();
    await expect(client.request('ECHO', { text: 'x' })).rejects.toMatchObject({
      code: 'RATE_LIMITED',
    });
  });

  it('a malformed ack is rejected (the client validates replies too)', async () => {
    server.reply('ECHO', () => ({ ok: true, data: { wrong: 1 } }) as never);
    await connected();
    await expect(client.request('ECHO', { text: 'x' })).rejects.toMatchObject({
      code: 'BAD_REPLY',
    });
  });

  it('no ack in time → TIMEOUT', async () => {
    server.reply('ECHO', () => undefined);
    await connected();
    await expect(client.request('ECHO', { text: 'x' })).rejects.toMatchObject({ code: 'TIMEOUT' });
  });

  it('THE TRAP, closed: offline commands fail at once and are NEVER sent later', async () => {
    await connected();
    client.disconnect();
    const err: unknown = await client
      .request('ECHO', { text: 'placed while offline' })
      .catch((e) => e);
    expect(err).toBeInstanceOf(CommandError);
    expect((err as CommandError).code).toBe('OFFLINE');
    client.connect();
    await eventually(() => expect(client.getSnapshot().state).toBe('CONNECTED'));
    await sleep(50);
    // socket.io-client's default would have delivered it now, seconds late.
    expect(server.commands.map((c) => c.type)).not.toContain('ECHO');
  });

  it('pushed frames are validated: valid → onEvent, invalid → onInvalidFrame', async () => {
    const events: ServerEvent[] = [];
    const invalid: string[] = [];
    client.onEvent((e) => events.push(e));
    client.onInvalidFrame((e) => invalid.push(e.code));
    await connected();
    server.send({
      type: 'SERVER_TIME',
      stream: 'control',
      seq: 1,
      timestamp: '2026-12-02T00:00:00.000Z',
      payload: { serverTime: '2026-12-02T00:00:00.000Z' },
    });
    server.send({ type: 'SERVER_TIME', stream: 'control', seq: 0 });
    await eventually(() => expect(events.length + invalid.length).toBe(2));
    expect(events.map((e) => e.type)).toEqual(['SERVER_TIME']);
    expect(invalid).toEqual(['INVALID_MESSAGE']);
  });

  it('transport lost → RECONNECTING → new session: re-SUBSCRIBEs (RESYNCING) → CONNECTED', async () => {
    const seen: MarketSymbol[][] = [];
    client.onSubscriptions((s) => seen.push(s));
    await connected();
    await client.setSubscription('BTCUSDT', true);
    expect(seen).toEqual([['BTCUSDT']]);

    const states: string[] = [];
    client.subscribe((s) => states.push(s.state));
    server.dropTransport();
    await server.connections(2);
    await eventually(() => expect(seen).toHaveLength(2));
    await eventually(() => expect(client.getSnapshot().state).toBe('CONNECTED'));
    expect(states).toContain('RECONNECTING');
    expect(states).toContain('RESYNCING');
    expect(client.getSnapshot()).toMatchObject({
      reconnectCount: 1,
      lastDisconnect: 'transport close',
    });
    // Rooms died with the old session: the client asked for them again by itself.
    expect(seen).toEqual([['BTCUSDT'], ['BTCUSDT']]);
  });

  it('server-side disconnect is final: DISCONNECTED, no automatic reconnect', async () => {
    await connected();
    server.kick();
    await eventually(() => expect(client.getSnapshot().state).toBe('DISCONNECTED'));
    expect(client.getSnapshot().lastDisconnect).toBe('io server disconnect');
    await sleep(100); // negative proof (Lesson 15): a fixed wait proves nothing happens
    expect(client.getSnapshot().state).toBe('DISCONNECTED');
  });

  it('Lesson 15: three reconnects do not multiply listeners (one frame → one onEvent)', async () => {
    const events: ServerEvent[] = [];
    client.onEvent((e) => events.push(e));
    await connected();
    for (let total = 2; total <= 4; total++) {
      server.dropTransport();
      await server.connections(total);
      await eventually(() => expect(client.getSnapshot().state).toBe('CONNECTED'));
    }
    expect(client.getSnapshot().reconnectCount).toBe(3);

    server.send({
      type: 'SERVER_TIME',
      stream: 'control',
      seq: 1,
      timestamp: '2026-12-02T00:00:00.000Z',
      payload: { serverTime: '2026-12-02T00:00:00.000Z' },
    });
    await eventually(() => expect(events).toHaveLength(1));
    // Negative proof: a listener registered once per connect would deliver copies 2, 3, 4 now.
    await sleep(50);
    expect(events).toHaveLength(1);
  });
});
