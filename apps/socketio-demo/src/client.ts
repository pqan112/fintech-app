import { randomUUID } from 'node:crypto';
import { io, type Socket } from 'socket.io-client';
import type { ClientToServerEvents, DemoSymbol, ServerToClientEvents } from './protocol.ts';

/**
 * Lesson 13: a Socket.IO client in the terminal. Run the server, run this, then press Ctrl+C
 * on the SERVER and start it again. Watch:
 *   - reconnect attempts happen by themselves (no ConnectionManager to write);
 *   - after a restart recovered=false: the rooms are gone, we must subscribe again;
 *   - the order placed while offline is NOT rejected: it waits in the send buffer and reaches
 *     the server seconds later ("late by …"). In trading that is a stale order.
 */
const url = process.env.DEMO_URL ?? 'http://localhost:3001';
const symbol: DemoSymbol = 'BTCUSDT';

const socket: Socket<ServerToClientEvents, ClientToServerEvents> = io(url, {
  // Default is polling first, then upgrade to WebSocket. Force polling to see the fallback:
  // transports: ['polling'],
  reconnectionDelay: 500, // backoff base: 500 ms, x2 each try, randomizationFactor 0.5 (jitter)
  reconnectionDelayMax: 5_000,
});

let ticks = 0;
let lastN = 0;
let lost = 0;

socket.on('connect', () => {
  console.log(
    `connected id=${socket.id} transport=${socket.io.engine.transport.name} recovered=${socket.recovered}`,
  );
  socket.io.engine.once('upgrade', (t) => console.log(`upgraded to ${t.name}`));
  if (socket.recovered) return; // rooms and missed events were restored by the server
  // A fresh session: server-side rooms died with the old one. Subscribe again.
  socket.emit('subscribe', symbol, (reply) => console.log('subscribe ack', reply));
  lastN = 0;
});

socket.on('disconnect', (reason) => {
  console.log(`disconnected (${reason})${socket.active ? ', will reconnect' : ', NO reconnect'}`);
  // The trap: emit while offline does not fail. It is buffered and sent on reconnect.
  placeOrder('placed while OFFLINE');
});
socket.io.on('reconnect_attempt', (n) => console.log(`reconnect attempt ${n}`));

socket.on('price', (tick) => {
  ticks += 1;
  // Socket.IO has no seq. Our own counter n is the only way to see a hole.
  if (lastN && tick.n !== lastN + 1) lost += tick.n - lastN - 1;
  lastN = tick.n;
});

setInterval(() => {
  if (socket.connected) console.log(`${symbol} ticks/s=${ticks} lost so far=${lost}`);
  ticks = 0;
}, 1000);

function placeOrder(label: string): void {
  const order = {
    clientOrderId: randomUUID(),
    symbol,
    side: 'BUY' as const,
    price: '90000.00',
    quantity: '0.010',
    createdAt: Date.now(),
  };
  socket.timeout(30_000).emit('placeOrder', order, (err, reply) => {
    if (err) return console.log(`${label}: no ack in 30 s`);
    if (!reply.ok) return console.log(`${label}: rejected ${reply.error}`);
    console.log(`${label}: ack, late by ${reply.receivedAt - order.createdAt} ms`);
  });
}

setInterval(() => placeOrder('order'), 5_000);
