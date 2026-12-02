import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import type { WebSocket } from 'ws';
import {
  ClientConnection,
  RATE_LIMIT_CLOSE_AFTER,
  SLOW_DROP_BYTES,
  SLOW_TERMINATE_BYTES,
  type ConnectionObserver,
} from './client-connection.js';
import { TokenBucket } from './token-bucket.js';

/** Only what ClientConnection.heartbeat() touches: 'pong' events, ping() and terminate(). */
class FakeSocket extends EventEmitter {
  readyState = 1;
  ping = vi.fn();
  terminate = vi.fn();
  send = vi.fn();
  close = vi.fn();
  bufferedAmount = 0;
}

function setup() {
  const socket = new FakeSocket();
  const connection = new ClientConnection('c1', socket as unknown as WebSocket);
  return { socket, connection };
}

describe('ClientConnection heartbeat (server side, Lesson 04)', () => {
  it('pings on the first beat', () => {
    const { socket, connection } = setup();
    expect(connection.heartbeat()).toBe(true);
    expect(socket.ping).toHaveBeenCalledTimes(1);
    expect(socket.terminate).not.toHaveBeenCalled();
  });

  it('keeps a peer that answers every ping', () => {
    const { socket, connection } = setup();
    for (let i = 0; i < 3; i++) {
      expect(connection.heartbeat()).toBe(true);
      socket.emit('pong');
    }
    expect(socket.ping).toHaveBeenCalledTimes(3);
    expect(socket.terminate).not.toHaveBeenCalled();
  });

  it('terminates a peer that missed one pong', () => {
    const { socket, connection } = setup();
    connection.heartbeat();
    // no pong: the peer is gone (or half-open)
    expect(connection.heartbeat()).toBe(false);
    expect(socket.terminate).toHaveBeenCalledTimes(1);
    expect(socket.ping).toHaveBeenCalledTimes(1);
  });
});

describe('ClientConnection slow consumer (Lesson 14)', () => {
  function slow() {
    const socket = new FakeSocket();
    const observer: ConnectionObserver = {
      sent: vi.fn(),
      dropped: vi.fn(),
      terminatedSlow: vi.fn(),
    };
    const connection = new ClientConnection('c1', socket as unknown as WebSocket, observer);
    return { socket, observer, connection };
  }

  it('sends normally and reports the bytes', () => {
    const { socket, observer, connection } = slow();
    connection.sendFrame('{"x":1}');
    expect(socket.send).toHaveBeenCalledWith('{"x":1}');
    expect(observer.sent).toHaveBeenCalledWith(7);
  });

  it('> 1 MB queued: stream frames are DROPPED (seq lets the client recover), control frames still go', () => {
    const { socket, observer, connection } = slow();
    socket.bufferedAmount = SLOW_DROP_BYTES + 1;
    connection.sendFrame('{"market":1}');
    expect(socket.send).not.toHaveBeenCalled();
    expect(observer.dropped).toHaveBeenCalledTimes(1);
    connection.send('PONG', { requestId: 'r1' });
    expect(socket.send).toHaveBeenCalledTimes(1);
    expect(socket.terminate).not.toHaveBeenCalled();
  });

  it('> 8 MB queued: the client is terminated', () => {
    const { socket, observer, connection } = slow();
    socket.bufferedAmount = SLOW_TERMINATE_BYTES + 1;
    connection.sendFrame('{"market":1}');
    connection.send('PONG', { requestId: 'r1' });
    expect(socket.send).not.toHaveBeenCalled();
    expect(socket.terminate).toHaveBeenCalled();
    expect(observer.terminatedSlow).toHaveBeenCalled();
  });
});

describe('ClientConnection rate limit (Lesson 14)', () => {
  it('allow while tokens last, ERROR once, then silent, then close', () => {
    const socket = new FakeSocket();
    const frozenClock = () => 0; // no refill during the test
    const connection = new ClientConnection(
      'c1',
      socket as unknown as WebSocket,
      undefined,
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
    const socket = new FakeSocket();
    const connection = new ClientConnection(
      'c1',
      socket as unknown as WebSocket,
      undefined,
      new TokenBucket(1, 1, () => now),
    );
    expect(connection.rateLimit()).toBe('allow');
    expect(connection.rateLimit()).toBe('reject-first');
    now += 1000; // one token refilled
    expect(connection.rateLimit()).toBe('allow');
    expect(connection.rateLimit()).toBe('reject-first'); // first again, not 'reject'
  });
});
