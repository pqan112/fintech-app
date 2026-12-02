import { fileURLToPath } from 'node:url';

/**
 * Lesson 13: talk to the Socket.IO server with a PLAIN WebSocket and print every frame.
 * This is what DevTools → Network → WS → Messages shows for a Socket.IO page.
 *
 *   Engine.IO (transport) packet types, the FIRST character:
 *     0 open (handshake JSON)   1 close   2 ping   3 pong   4 message   6 noop
 *   Socket.IO packet types, the SECOND character (inside an Engine.IO "4 message"):
 *     0 CONNECT   1 DISCONNECT   2 EVENT   3 ACK   4 CONNECT_ERROR
 *
 *   42["price",{...}]          = 4 message + 2 EVENT, name "price"
 *   420["subscribe","BTCUSDT"] = EVENT that wants an ack, ack id 0
 *   430[{"ok":true,...}]       = 4 message + 3 ACK for id 0
 *
 * A plain WebSocket client CAN speak this protocol, but only by re-implementing it, which is
 * exactly why "Socket.IO server + WebSocket client" (or the reverse) does not work out of the box.
 */
export function describeFrame(frame: string): string {
  switch (frame[0]) {
    case '0':
      return 'Engine.IO OPEN (handshake: sid, upgrades, pingInterval, pingTimeout, maxPayload)';
    case '2':
      return 'Engine.IO PING from server → we must answer "3"';
    case '3':
      return 'Engine.IO PONG';
    case '4':
      switch (frame[1]) {
        case '0':
          return 'Socket.IO CONNECT (namespace "/" joined)';
        case '2':
          return 'Socket.IO EVENT';
        case '3':
          return 'Socket.IO ACK (reply to an emit with callback)';
        case '4':
          return 'Socket.IO CONNECT_ERROR';
        default:
          return 'Socket.IO packet';
      }
    default:
      return 'other';
  }
}

/**
 * Opens a raw WebSocket, does the Socket.IO handshake by hand, subscribes to one symbol with
 * an ack, and returns the first `count` frames received.
 */
export function captureFrames(baseUrl: string, count: number, timeoutMs = 5000): Promise<string[]> {
  const url = `${baseUrl.replace(/^http/, 'ws')}/socket.io/?EIO=4&transport=websocket`;
  const frames: string[] = [];
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const timer = setTimeout(() => {
      ws.close();
      reject(new Error(`only ${frames.length}/${count} frames: ${frames.join(' | ')}`));
    }, timeoutMs);
    ws.onmessage = (message) => {
      const frame = String(message.data);
      frames.push(frame);
      if (frame.startsWith('0')) {
        ws.send('40'); // Engine.IO open → Socket.IO CONNECT to "/"
      } else if (frame.startsWith('40')) {
        ws.send('420["subscribe","BTCUSDT"]'); // EVENT with ack id 0
      } else if (frame === '2') {
        ws.send('3'); // heartbeat: answer the ping
      }
      if (frames.length >= count) {
        clearTimeout(timer);
        ws.close();
        resolve(frames);
      }
    };
    ws.onerror = () => {
      clearTimeout(timer);
      reject(new Error(`cannot open ${url}`));
    };
  });
}

/** The long-polling fallback: the same handshake over a plain HTTP GET. */
export async function pollingHandshake(baseUrl: string): Promise<string> {
  const res = await fetch(`${baseUrl}/socket.io/?EIO=4&transport=polling`);
  return res.text();
}

// `pnpm --filter @fintech/socketio-demo frames` (server must be running)
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const base = process.env.DEMO_URL ?? 'http://localhost:3001';
  console.log('--- HTTP long-polling handshake (the fallback transport) ---');
  console.log(await pollingHandshake(base));
  console.log('\n--- WebSocket transport, frame by frame ---');
  for (const frame of await captureFrames(base, 8, 10_000)) {
    console.log(
      `${frame.length.toString().padStart(4)} B  ${frame.padEnd(70).slice(0, 70)}  ${describeFrame(frame)}`,
    );
  }
}
