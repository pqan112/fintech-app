import { io, type Socket } from 'socket.io-client';
import { afterEach, describe, expect, it } from 'vitest';
import type {
  ClientToServerEvents,
  DemoSymbol,
  OrderRequest,
  PriceTick,
  ServerToClientEvents,
} from './protocol.ts';
import { captureFrames, pollingHandshake } from './raw-frames.ts';
import { createDemoServer, type DemoServer, type DemoServerOptions } from './server.ts';

type Client = Socket<ServerToClientEvents, ClientToServerEvents>;

/**
 * Lesson 13: what Socket.IO does (and does not do) for us, against a real server.
 * Every test answers "how did we build this ourselves in Lessons 01-06?".
 */
let server: DemoServer | null = null;
const clients: Client[] = [];

afterEach(async () => {
  for (const c of clients.splice(0)) c.disconnect();
  await server?.close();
  server = null;
});

async function start(options: DemoServerOptions = {}): Promise<DemoServer> {
  server = await createDemoServer({ ticksPerSecond: 50, ...options });
  return server;
}

function connect(port: number, reconnectionDelay = 20): Client {
  const client: Client = io(`http://localhost:${port}`, {
    transports: ['websocket'],
    reconnectionDelay,
    reconnectionDelayMax: reconnectionDelay,
    randomizationFactor: 0,
  });
  clients.push(client);
  return client;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const nextConnect = (c: Client) => new Promise<void>((resolve) => c.once('connect', resolve));

async function subscribed(c: Client, symbol: DemoSymbol): Promise<PriceTick[]> {
  const ticks: PriceTick[] = [];
  c.on('price', (t) => ticks.push(t));
  const reply = await c.emitWithAck('subscribe', symbol);
  expect(reply.ok).toBe(true);
  return ticks;
}

/** Simulates a network drop on the client side: the transport dies, the session may not. */
function dropTransport(c: Client): void {
  c.io.engine.close();
}

const order = (): OrderRequest => ({
  clientOrderId: crypto.randomUUID(),
  symbol: 'BTCUSDT',
  side: 'BUY',
  price: '90000.00',
  quantity: '0.010',
  createdAt: Date.now(),
});

describe('framing (what is on the wire)', () => {
  it('Engine.IO open, Socket.IO connect, an ACK and EVENT frames', async () => {
    const s = await start();
    const frames = await captureFrames(`http://localhost:${s.port}`, 5);
    expect(frames[0]).toMatch(/^0\{"sid":"[^"]+","upgrades":\[\],"pingInterval":5000/);
    expect(frames[1]).toMatch(/^40\{"sid":/);
    expect(frames).toContainEqual(
      expect.stringMatching(/^430\[\{"ok":true,"rooms":\["BTCUSDT"\]\}\]$/),
    );
    expect(frames).toContainEqual(expect.stringMatching(/^42\["price",\{"symbol":"BTCUSDT"/));
  });

  it('the same handshake works over HTTP long-polling (the fallback)', async () => {
    const s = await start();
    const body = await pollingHandshake(`http://localhost:${s.port}`);
    expect(body).toMatch(/^0\{"sid":/);
    expect(body).toContain('"upgrades":["websocket"]');
  });
});

describe('rooms and acks (our SUBSCRIBE + requestId)', () => {
  it('a room only receives its own symbol', async () => {
    const s = await start();
    const btc = await subscribed(connect(s.port), 'BTCUSDT');
    const eth = await subscribed(connect(s.port), 'ETHUSDT');
    await sleep(150);
    expect(btc.length).toBeGreaterThan(0);
    expect(eth.length).toBeGreaterThan(0);
    expect(new Set(btc.map((t) => t.symbol))).toEqual(new Set(['BTCUSDT']));
    expect(new Set(eth.map((t) => t.symbol))).toEqual(new Set(['ETHUSDT']));
  });

  it('types do not validate: the server must check what arrives', async () => {
    const s = await start();
    const c = connect(s.port);
    const reply = await c.emitWithAck('subscribe', 'DOGEUSDT' as DemoSymbol);
    expect(reply).toEqual({ ok: false, error: 'unknown symbol DOGEUSDT' });
  });

  it('an ack that never comes: timeout() turns it into an error', async () => {
    const s = await start();
    const c = connect(s.port);
    await expect(c.timeout(100).emitWithAck('slow')).rejects.toThrow('operation has timed out');
  });
});

describe('reconnect (our ConnectionManager, Lesson 04)', () => {
  it('network drop → automatic reconnect, but a NEW session: rooms are gone', async () => {
    const s = await start(); // no connectionStateRecovery
    const c = connect(s.port);
    const ticks = await subscribed(c, 'BTCUSDT');
    const firstId = c.id;
    dropTransport(c);
    await nextConnect(c);
    expect(c.id).not.toBe(firstId);
    // undefined, not false: the client only sets it when the server offers recovery at all.
    expect(c.recovered).toBeFalsy();
    const before = ticks.length;
    await sleep(150);
    expect(ticks.length).toBe(before); // still connected, but nobody re-joined the room
  });

  it('server-side disconnect(): the client does NOT reconnect', async () => {
    const s = await start();
    const c = connect(s.port);
    await nextConnect(c);
    const reason = new Promise<string>((resolve) => c.once('disconnect', resolve));
    s.io.sockets.sockets.get(c.id!)!.disconnect(true);
    expect(await reason).toBe('io server disconnect');
    await sleep(100);
    expect(c.connected).toBe(false);
    expect(c.active).toBe(false);
  });

  it('THE TRAP: an order emitted while offline is buffered and sent late, not rejected', async () => {
    const s = await start();
    const c = connect(s.port, 300); // offline for ~300 ms
    await nextConnect(c);
    const placed = order();
    c.once('disconnect', () => {
      c.emit('placeOrder', placed, () => undefined); // no error: it goes to the send buffer
    });
    dropTransport(c);
    await nextConnect(c);
    await sleep(50);
    const received = s.orders.find((o) => o.order.clientOrderId === placed.clientOrderId);
    expect(received).toBeDefined();
    expect(received!.receivedAt - placed.createdAt).toBeGreaterThanOrEqual(250);
  });
});

describe('connectionStateRecovery (our seq + replay, Lesson 05)', () => {
  it('short drop: session restored, rooms kept, missed ticks replayed without a hole', async () => {
    const s = await start({ recoveryMs: 2_000 });
    const c = connect(s.port, 200); // offline ~200 ms ≈ 10 ticks at 50/s
    const ticks = await subscribed(c, 'BTCUSDT');
    await sleep(100);
    dropTransport(c);
    await nextConnect(c);
    expect(c.recovered).toBe(true);
    await sleep(100);
    const n = ticks.map((t) => t.n);
    expect(n).toEqual(Array.from({ length: n.length }, (_, i) => n[0]! + i)); // contiguous
  });

  it('drop longer than the window: new session, and only OUR counter shows the hole', async () => {
    const s = await start({ recoveryMs: 100 });
    const c = connect(s.port, 400);
    const ticks = await subscribed(c, 'BTCUSDT');
    c.on('connect', () => void c.emitWithAck('subscribe', 'BTCUSDT')); // re-join on new session
    await sleep(100);
    dropTransport(c);
    await nextConnect(c);
    expect(c.recovered).toBe(false);
    await sleep(150);
    const n = ticks.map((t) => t.n);
    const holes = n.slice(1).filter((value, i) => value !== n[i]! + 1);
    expect(holes.length).toBeGreaterThan(0); // Socket.IO itself never told us
  });
});
