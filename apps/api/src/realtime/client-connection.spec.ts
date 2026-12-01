import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import type { WebSocket } from 'ws';
import { ClientConnection } from './client-connection.js';

/** Only what ClientConnection.heartbeat() touches: 'pong' events, ping() and terminate(). */
class FakeSocket extends EventEmitter {
  readyState = 1;
  ping = vi.fn();
  terminate = vi.fn();
  send = vi.fn();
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
