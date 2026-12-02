import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Server, Socket } from 'socket.io';
import { ServerMetrics } from '../observability/server-metrics.js';
import { ClientConnection, RATE_LIMIT_CLOSE_AFTER } from './client-connection.js';
import {
  ConnectionRegistry,
  SLOW_CHECK_MS,
  SLOW_DROP_PACKETS,
  SLOW_TERMINATE_PACKETS,
} from './connection-registry.js';
import { TokenBucket } from './token-bucket.js';

/** Only what ClientConnection and the slow-consumer check touch. */
function fakeSocket(id = 'c1') {
  const rooms = new Set<string>([id]);
  return {
    id,
    rooms,
    connected: true,
    conn: { writeBuffer: [] as unknown[], close: vi.fn() },
    join: vi.fn((r: string | string[]) => [r].flat().forEach((x) => rooms.add(x))),
    leave: vi.fn((r: string) => rooms.delete(r)),
    emit: vi.fn(),
    disconnect: vi.fn(),
  };
}
const asSocket = (s: ReturnType<typeof fakeSocket>) => s as unknown as Socket;

describe('ClientConnection rate limit (Lesson 14)', () => {
  it('allow while tokens last, RATE_LIMITED once, then silent, then close', () => {
    const frozenClock = () => 0; // no refill during the test
    const connection = new ClientConnection(
      asSocket(fakeSocket()),
      new TokenBucket(3, 1, frozenClock),
    );
    const verdicts = Array.from({ length: 3 + RATE_LIMIT_CLOSE_AFTER }, () =>
      connection.rateLimit(),
    );
    expect(verdicts.slice(0, 3)).toEqual(['allow', 'allow', 'allow']);
    expect(verdicts[3]).toBe('reject-first');
    expect(verdicts.slice(4, -1).every((v) => v === 'reject')).toBe(true);
    expect(verdicts.at(-1)).toBe('close');
  });

  it('an accepted command resets the streak', () => {
    let now = 0;
    const connection = new ClientConnection(
      asSocket(fakeSocket()),
      new TokenBucket(1, 1, () => now),
    );
    expect(connection.rateLimit()).toBe('allow');
    expect(connection.rateLimit()).toBe('reject-first');
    now += 1000; // one token refilled
    expect(connection.rateLimit()).toBe('allow');
    expect(connection.rateLimit()).toBe('reject-first'); // first again, not 'reject'
  });
});

describe('ClientConnection control envelope + rooms', () => {
  it('numbers control frames 1, 2, 3 and skips a disconnected socket', () => {
    const socket = fakeSocket();
    const connection = new ClientConnection(asSocket(socket));
    connection.send('SERVER_TIME', { serverTime: '2026-12-02T00:00:00.000Z' });
    connection.send('SIMULATOR_STATUS', { rate: 10 });
    socket.connected = false;
    connection.send('SIMULATOR_STATUS', { rate: 100 });
    expect(socket.emit.mock.calls.map(([, frame]) => (frame as { seq: number }).seq)).toEqual([
      1, 2,
    ]);
  });

  it('subscriptions are rooms, reported in SYMBOLS order', () => {
    const connection = new ClientConnection(asSocket(fakeSocket()));
    connection.join(['SOLUSDT', 'BTCUSDT']);
    expect(connection.subscriptions).toEqual(['BTCUSDT', 'SOLUSDT']);
    connection.leave(['BTCUSDT']);
    expect(connection.subscriptions).toEqual(['SOLUSDT']);
  });
});

describe('slow consumers (Lesson 14, Engine.IO writeBuffer)', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('> 500 queued: joins "slow" (market frames skip it); back under: leaves; > 5000: disconnected', () => {
    vi.useFakeTimers();
    const metrics = new ServerMetrics();
    const registry = new ConnectionRegistry(metrics);
    registry.attach({} as Server);
    const socket = fakeSocket();
    registry.add(asSocket(socket));

    socket.conn.writeBuffer.length = SLOW_DROP_PACKETS + 1;
    vi.advanceTimersByTime(SLOW_CHECK_MS);
    expect(socket.rooms.has('slow')).toBe(true);

    socket.conn.writeBuffer.length = 0;
    vi.advanceTimersByTime(SLOW_CHECK_MS);
    expect(socket.rooms.has('slow')).toBe(false);

    socket.conn.writeBuffer.length = SLOW_TERMINATE_PACKETS + 1;
    vi.advanceTimersByTime(SLOW_CHECK_MS);
    expect(socket.disconnect).toHaveBeenCalledWith(true);
    expect(metrics.snapshot(0).totals.slowTerminated).toBe(1);
    registry.onModuleDestroy();
  });
});
