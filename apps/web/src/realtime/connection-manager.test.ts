import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ServerEvent } from '@fintech/shared';
import {
  ConnectionManager,
  HEARTBEAT_TIMEOUT_CODE,
  type ConnectionState,
} from './connection-manager';
import { WsClient } from './ws-client';
import { Fake, FakeWebSocket, lastSocket } from './testing/fake-websocket';

const at = '2026-12-01T10:00:00.000Z';
let seq = 0;
const event = (type: string, payload: unknown) => ({
  type,
  stream: 'control',
  seq: ++seq,
  timestamp: at,
  payload,
});

/** random() = 0.5 → delay is exactly half the ceiling: 250, 500, 1000, 2000 ... */
function setup() {
  const manager = new ConnectionManager(new WsClient('ws://test/ws', Fake), {
    random: () => 0.5,
    pingIntervalMs: 5000,
    pongTimeoutMs: 3000,
  });
  const states: ConnectionState[] = [];
  manager.subscribe((s) => {
    if (states.at(-1) !== s.state) states.push(s.state);
  });
  return { manager, states };
}

/** Answers the most recent PING on the current socket. */
function answerPing(socket = lastSocket()) {
  const ping = socket.commands().findLast((c) => c.type === 'PING')!;
  socket.serverSends(event('PONG', { requestId: ping.requestId }));
}

describe('ConnectionManager', () => {
  beforeEach(() => {
    FakeWebSocket.instances = [];
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('DISCONNECTED → CONNECTING → CONNECTED', () => {
    const { manager, states } = setup();
    expect(manager.getSnapshot().state).toBe('DISCONNECTED');
    manager.connect();
    lastSocket().serverAccepts();
    expect(states).toEqual(['CONNECTING', 'CONNECTED']);
  });

  it('reconnects after a drop, waiting longer each failed attempt (exponential backoff)', () => {
    const { manager } = setup();
    manager.connect();
    lastSocket().serverAccepts();

    const delays: number[] = [];
    for (let i = 0; i < 4; i++) {
      lastSocket().networkDrops(); // connection lost, then every retry is refused
      const snap = manager.getSnapshot();
      expect(snap.state).toBe('RECONNECTING');
      delays.push(snap.nextRetryInMs!);

      const sockets = FakeWebSocket.instances.length;
      vi.advanceTimersByTime(snap.nextRetryInMs! - 1);
      expect(FakeWebSocket.instances).toHaveLength(sockets); // not yet: no tight loop
      vi.advanceTimersByTime(1);
      expect(FakeWebSocket.instances).toHaveLength(sockets + 1);
    }
    expect(delays).toEqual([250, 500, 1000, 2000]);
    expect(manager.getSnapshot().attempt).toBe(4);
  });

  it('counts a successful reconnect and resets the backoff after a heartbeat round trip', () => {
    const { manager, states } = setup();
    manager.connect();
    lastSocket().serverAccepts();
    lastSocket().networkDrops();
    vi.advanceTimersByTime(250);
    lastSocket().networkDrops(); // retry refused
    vi.advanceTimersByTime(500);
    lastSocket().serverAccepts();

    expect(states).toEqual(['CONNECTING', 'CONNECTED', 'RECONNECTING', 'CONNECTED']);
    expect(manager.getSnapshot().reconnectCount).toBe(1);
    expect(manager.getSnapshot().attempt).toBe(2); // not reset on 'open' alone

    vi.advanceTimersByTime(5000); // first PING
    answerPing();
    expect(manager.getSnapshot().attempt).toBe(0);
  });

  it('never reconnects after a manual disconnect', () => {
    const { manager } = setup();
    manager.connect();
    lastSocket().serverAccepts();
    manager.disconnect();

    expect(lastSocket().closedWith).toEqual({ code: 1000, reason: 'user clicked disconnect' });
    vi.advanceTimersByTime(60_000);
    expect(FakeWebSocket.instances).toHaveLength(1);
    expect(manager.getSnapshot().state).toBe('DISCONNECTED');
  });

  it('disconnect() while waiting for a retry cancels the retry', () => {
    const { manager } = setup();
    manager.connect();
    lastSocket().serverAccepts();
    lastSocket().networkDrops();
    manager.disconnect();
    vi.advanceTimersByTime(60_000);
    expect(FakeWebSocket.instances).toHaveLength(1);
  });

  it('reconnectNow() skips the backoff wait', () => {
    const { manager } = setup();
    manager.connect();
    lastSocket().serverAccepts();
    lastSocket().networkDrops();
    expect(FakeWebSocket.instances).toHaveLength(1);

    manager.reconnectNow();
    expect(FakeWebSocket.instances).toHaveLength(2);
    vi.advanceTimersByTime(60_000); // the old timer was cancelled: no third socket
    expect(FakeWebSocket.instances).toHaveLength(2);
  });

  it('closes a silent socket when PONG does not arrive in time, then reconnects', () => {
    const { manager } = setup();
    manager.connect();
    const socket = lastSocket();
    socket.serverAccepts();

    vi.advanceTimersByTime(5000);
    expect(socket.commands().map((c) => c.type)).toEqual(['PING']);
    vi.advanceTimersByTime(2999);
    expect(manager.getSnapshot().state).toBe('CONNECTED');
    vi.advanceTimersByTime(1);

    expect(socket.closedWith).toEqual({
      code: HEARTBEAT_TIMEOUT_CODE,
      reason: 'heartbeat timeout',
    });
    expect(manager.getSnapshot()).toMatchObject({
      state: 'RECONNECTING',
      lastClose: { code: HEARTBEAT_TIMEOUT_CODE },
    });
  });

  it('keeps a healthy socket and measures RTT', () => {
    let now = 1000;
    const manager = new ConnectionManager(new WsClient('ws://test/ws', Fake), {
      now: () => now,
    });
    manager.connect();
    lastSocket().serverAccepts();
    for (let i = 0; i < 3; i++) {
      vi.advanceTimersByTime(5000);
      now += 42;
      answerPing();
    }
    vi.advanceTimersByTime(3000);
    expect(manager.getSnapshot()).toMatchObject({ state: 'CONNECTED', rttMs: 42 });
    expect(FakeWebSocket.instances).toHaveLength(1);
  });

  it('freeze() simulates half-open: events stop, only the heartbeat notices', () => {
    const { manager } = setup();
    const received: ServerEvent[] = [];
    manager.onEvent((e) => received.push(e));
    manager.connect();
    lastSocket().serverAccepts();

    manager.freeze();
    lastSocket().serverSends(event('SERVER_TIME', { serverTime: at }));
    expect(received).toEqual([]);

    vi.advanceTimersByTime(5000);
    answerPing(); // the server answers, but the frozen socket drops it
    vi.advanceTimersByTime(3000);
    expect(manager.getSnapshot()).toMatchObject({ state: 'RECONNECTING', frozen: false });
  });

  it('RESYNCING re-subscribes the desired symbols on the new socket', () => {
    const { manager, states } = setup();
    manager.connect();
    lastSocket().serverAccepts();
    manager.setSubscription('BTCUSDT', true);
    manager.setSubscription('SOLUSDT', true);
    manager.setSubscription('SOLUSDT', false);
    lastSocket().networkDrops();
    vi.advanceTimersByTime(250);

    const socket = lastSocket();
    socket.serverAccepts();
    expect(manager.getSnapshot().state).toBe('RESYNCING');
    const resub = socket.commands()[0]!;
    expect(resub).toMatchObject({ type: 'SUBSCRIBE', payload: { symbols: ['BTCUSDT'] } });

    socket.serverSends(
      event('SUBSCRIBED', { requestId: resub.requestId, subscriptions: ['BTCUSDT'] }),
    );
    expect(states).toEqual(['CONNECTING', 'CONNECTED', 'RECONNECTING', 'RESYNCING', 'CONNECTED']);
  });

  it('dispose() clears every timer and closes the socket', () => {
    const { manager } = setup();
    manager.connect();
    lastSocket().serverAccepts();
    lastSocket().networkDrops();
    manager.dispose();
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(60_000);
    expect(FakeWebSocket.instances).toHaveLength(1);
  });
});
